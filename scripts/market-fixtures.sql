-- Synthetic identities on a new isolated stack. Same local-only password as seed buyers.
begin;
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,confirmation_token,recovery_token,email_change_token_new,email_change,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user)
select instance_id,md5('participant'||i)::uuid,aud,role,'p10-'||i||'@samatva.local',encrypted_password,now(),'','','','',raw_app_meta_data,jsonb_build_object('display_name','Market tester '||i),now(),now(),false
from auth.users cross join generate_series(1,100) i where email='buyer1@samatva.local';
insert into auth.identities(id,user_id,identity_data,provider,provider_id,last_sign_in_at,created_at,updated_at)
select gen_random_uuid(),id,jsonb_build_object('sub',id::text,'email',email,'email_verified',true),'email',id::text,now(),now(),now() from auth.users where email like 'p10-%';
insert into public.availability_enquiries(buyer_user_id,shop_org_id,sku,requested_qty,requested_date,pickup_location,status,created_at,updated_at,retail_offer_expires_at)
select md5('participant'||i)::uuid,'10000000-0000-4000-a000-000000000001',0,2,current_date+1,'Kothrud',case when j=0 then 'offered' when j=1 then 'open' else 'cancelled' end,
 now()-(502-j)*interval '1 hour',now()-(502-j)*interval '1 hour',now()+interval '2 days'
 from generate_series(1,100)i cross join generate_series(0,501)j where i=1 or j<=24;
insert into public.catalog_variants(sku,code,product_id,name_en,name_hi,name_mr,aliases,unit_label,sort_order)
select 10000+i,'lab-'||i,v.product_id, (array['Sona rice','Tur dal','Whole wheat flour','Jaggery','Groundnut oil','Poha','Ragi','Tea'])[1+i%8]||' '||i,'पैक '||i,'पॅक '||i,array['local-'||i],'1 pack',1000+i from generate_series(1,10000)i cross join public.catalog_variants v where v.sku=0;
analyze public.availability_enquiries;
analyze public.catalog_variants;
commit;
