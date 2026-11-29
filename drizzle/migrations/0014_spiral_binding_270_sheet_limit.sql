CREATE OR REPLACE FUNCTION public.quote_binding(_pages integer)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT price
  FROM public.binding_prices
  WHERE _pages BETWEEN min_pages AND max_pages
    AND _pages <= 270
  ORDER BY min_pages
  LIMIT 1
$$;

GRANT EXECUTE ON FUNCTION public.quote_binding(integer) TO anon, authenticated;