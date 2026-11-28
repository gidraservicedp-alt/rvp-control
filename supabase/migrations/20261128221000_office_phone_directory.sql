create function public.rpv_office_directory(p_page integer default 0, p_query text default '') returns jsonb
language plpgsql security definer set search_path='' as $$
declare reply jsonb; q text:=lower(trim(coalesce(p_query,''))); digits text:=regexp_replace(q,'[^0-9]','','g');
begin
 if not exists(select from public.admin_users where user_id=auth.uid() and is_active and role in ('owner','admin','dispatcher')) then raise insufficient_privilege; end if;
 if p_page is null or p_page not between 0 and 999 or length(q)>80 then raise exception 'Некоректний запит';end if;
 if not public.rpv_office_archive_allow(auth.uid()) then return jsonb_build_object('limited',true);end if;
 with contacts as (
 select coalesce(d.phone,'crm:'||d.id::text) k,d.phone,d.id card,null::uuid worker,d.card_title title,d.office_note note from public.rpv_supplier_archive_cards d
 union all select coalesce(public.rpv_archive_phone(c.phone),'rpv:'||c.id::text),public.rpv_archive_phone(c.phone),null,c.id,concat_ws(' ',c.first_name,c.last_name),c.region_name from public.contractors c),
 grouped as (select k,max(phone) phone,(array_agg(card order by card) filter(where card is not null))[1] card,
 (array_agg(worker order by worker) filter(where worker is not null))[1] worker,
 string_agg(distinct nullif(title,''),' / ' order by nullif(title,'')) title,
 string_agg(distinct nullif(note,''),' · ' order by nullif(note,'')) note from contacts group by k),
 found as (select g.*, (select count(distinct j.order_no) from public.rpv_supplier_archived_jobs j where j.phone=g.phone and j.assigned) jobs
 from grouped g where q='' or strpos(lower(concat_ws(' ',g.title,g.note)),q)>0 or (length(digits)>=4 and strpos(g.phone,digits)>0)),
 portion as (select card,worker,phone,title,left(note,180) note,jobs from found order by lower(title),k limit 8 offset p_page*8)
 select jsonb_build_object('total',(select count(*) from found),'rows',coalesce((select jsonb_agg(to_jsonb(p)) from portion p),'[]'::jsonb)) into reply;
 return reply;
end $$;
revoke all on function public.rpv_office_directory(integer,text) from public,anon;
grant execute on function public.rpv_office_directory(integer,text) to authenticated;
