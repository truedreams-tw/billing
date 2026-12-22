-- 12/22 Elvis 定：請款發票作廢（業主退回、改時間重開、金額錯誤）
-- 項目保留，只把那次請款作廢：原請款資料存進 invoice_voids，項目回到「未請款」，重開照一般請款登打。
-- 營業額（方案 A）：原請款月份不動，作廢當月扣回，重開時再計入。同月作廢又重開＝只算重開那筆。
CREATE TABLE IF NOT EXISTS public.invoice_voids (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id bigint NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  bill_date date NOT NULL,
  invoice_date date,
  invoice_no text,
  invoice_amount numeric NOT NULL,
  prepay_deduct numeric,
  retention_deduct numeric,
  diff_reason text,
  expected_receipt_date date,
  void_date date NOT NULL,
  doc_type text NOT NULL CHECK (doc_type IN ('作廢','折讓證明單')),
  reason text NOT NULL,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invoice_voids_item ON public.invoice_voids(item_id);
ALTER TABLE public.invoice_voids ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS read_all ON public.invoice_voids;
CREATE POLICY read_all ON public.invoice_voids FOR SELECT TO authenticated USING (my_role() IS NOT NULL);
DROP POLICY IF EXISTS admin_all ON public.invoice_voids;
CREATE POLICY admin_all ON public.invoice_voids FOR ALL TO authenticated USING (my_role() = 'admin') WITH CHECK (my_role() = 'admin');

-- 營業額調整列：每次作廢兩列，＋原請款（原日期）、－作廢扣回（作廢日）。各頁加總營業額時併入計算。
CREATE OR REPLACE VIEW public.v_revenue_adj WITH (security_invoker = true) AS
  SELECT 'v' || v.id || s.k AS id, v.id AS void_id, v.item_id, i.case_id, i.case_name, i.company, i.category, i.unit, i.block_id, i.block_title,
    i.block_kind, i.block_counts_revenue, i.counts_revenue, i.pz_shadow, i.in_weekly, i.case_sort, i.closed,
    CASE WHEN s.k = 'a' THEN i.name ELSE i.name || '（發票' || v.doc_type || '扣回）' END AS name,
    CASE WHEN s.k = 'a' THEN v.bill_date ELSE v.void_date END AS bill_date,
    CASE WHEN s.k = 'a' THEN coalesce(v.invoice_date, v.bill_date) ELSE v.void_date END AS invoice_date,
    CASE WHEN s.k = 'a' THEN v.invoice_amount ELSE -v.invoice_amount END AS invoice_amount,
    CASE WHEN s.k = 'a' THEN '原請款' ELSE '作廢扣回' END AS adj_kind,
    v.doc_type, v.reason, v.void_date
  FROM public.invoice_voids v
  JOIN public.v_items i ON i.id = v.item_id
  CROSS JOIN (VALUES ('a'), ('b')) s(k);
GRANT SELECT ON public.v_revenue_adj TO authenticated;

-- 發票作廢：可一次多個項目（同一張發票）。已有收款的不能作廢。
CREATE OR REPLACE FUNCTION public.void_invoices(p_op uuid, p_rows jsonb, p_void_date date, p_doc text, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare dup jsonb; r jsonb; it items; ids bigint[] := '{}';
begin
  dup := _op_begin(p_op, 'void_invoices'); if dup is not null then return dup; end if;
  if p_void_date is null then raise exception '請填作廢日期'; end if;
  if p_void_date > current_date + 31 then raise exception '作廢日期不合理，請確認'; end if;
  if p_doc is null or p_doc not in ('作廢','折讓證明單') then raise exception '請選作廢方式'; end if;
  if nullif(trim(coalesce(p_reason,'')),'') is null then raise exception '請填作廢原因'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception '沒有選項目'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    it := _check_fresh((r->>'id')::bigint, (r->>'updated_at')::timestamptz);
    if it.bill_date is null then raise exception '「%」還沒請款，不能作廢發票', it.name; end if;
    if exists (select 1 from receipts where item_id = it.id) then raise exception '「%」已經有收款，請先處理收款再作廢發票', it.name; end if;
    if p_void_date < it.bill_date then raise exception '作廢日期不可早於「%」的請款日', it.name; end if;
    insert into invoice_voids(item_id, bill_date, invoice_date, invoice_no, invoice_amount, prepay_deduct, retention_deduct, diff_reason,
                              expected_receipt_date, void_date, doc_type, reason)
    values (it.id, it.bill_date, it.invoice_date, it.invoice_no, coalesce(it.invoice_amount, 0), it.prepay_deduct, it.retention_deduct, it.diff_reason,
            it.expected_receipt_date, p_void_date, p_doc, trim(p_reason));
    update items set bill_date = null, invoice_date = null, invoice_no = null, invoice_amount = null, diff_reason = null,
      expected_receipt_date = null, prepay_deduct = 0, retention_deduct = 0, site_forecast_date = null,
      site_forecast_at = null, site_forecast_by = null
     where id = it.id;
    ids := ids || it.id;
  end loop;
  return _op_end(p_op, jsonb_build_object('ids', to_jsonb(ids)));
end $function$;
GRANT EXECUTE ON FUNCTION public.void_invoices(uuid, jsonb, date, text, text) TO authenticated;
