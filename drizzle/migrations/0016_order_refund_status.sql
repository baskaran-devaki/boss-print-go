ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS refund_status text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS refund_completed_at timestamptz;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_refund_status_check
  CHECK (refund_status IN ('not_started', 'pending', 'completed'));

ALTER TABLE public.orders
  ADD CONSTRAINT orders_refund_requires_cancelled
  CHECK (refund_status = 'not_started' OR order_status = 'cancelled');

DROP FUNCTION IF EXISTS public.track_order(text);

CREATE FUNCTION public.track_order(_token text)
RETURNS TABLE (
  order_code text,
  payment_status public.payment_status,
  order_status public.order_status,
  total_amount numeric,
  total_sides bigint,
  pages integer,
  copies integer,
  created_at timestamptz,
  refund_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT
    o.order_code,
    o.payment_status,
    o.order_status,
    o.total_amount,
    o.total_sides,
    o.pages,
    o.copies,
    o.created_at,
    o.refund_status
  FROM public.orders o
  WHERE o.tracking_token = _token
    AND (o.payment_provider <> 'razorpay' OR (o.payment_status = 'verified' AND o.razorpay_payment_id IS NOT NULL))
    AND (o.picked_up_at IS NULL OR o.picked_up_at > now() - interval '24 hours')
$function$;

GRANT EXECUTE ON FUNCTION public.track_order(text) TO anon, authenticated;
