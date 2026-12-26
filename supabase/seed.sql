-- SAMATVA synthetic local-only seed data (Phase 3)
-- Deterministic IDs so tests and local walkthroughs are reproducible.
-- Synthetic local test accounts ONLY. Do not use in production.

do $$
declare
  v_buyer1 uuid := '00000000-0000-4000-a000-000000000001';
  v_buyer2 uuid := '00000000-0000-4000-a000-000000000002';
  v_asha_user uuid := '00000000-0000-4000-a000-000000000011';
  v_ravi_user uuid := '00000000-0000-4000-a000-000000000012';
  v_sahyadri_user uuid := '00000000-0000-4000-a000-000000000021';
  v_deccan_user uuid := '00000000-0000-4000-a000-000000000022';

  v_asha_org uuid := '10000000-0000-4000-a000-000000000001';
  v_ravi_org uuid := '10000000-0000-4000-a000-000000000002';
  v_peth_org uuid := '10000000-0000-4000-a000-000000000003';
  v_sahyadri_org uuid := '20000000-0000-4000-a000-000000000001';
  v_deccan_org uuid := '20000000-0000-4000-a000-000000000002';

  v_pw text := extensions.crypt('SamatvaLocal#2026', extensions.gen_salt('bf'));
  v_user record;
  v_sku integer;
  v_asha_prices integer[] := array[8600, 2400, 2200, 1200, 4400, 3200, 5000, 15000, 5500, 10500];
  v_ravi_prices integer[] := array[9000, 2200, 2000, 1000, 3800, 3000, 5400, 15500, 5800, 11000];
  v_peth_prices integer[] := array[8200, 2000, 1900, 900, 3600, 2800, 4900, 14500, 5300, 10300];
  v_asha_stock integer[] := array[8, 12, 18, 6, 16, 9, 5, 0, 0, 4];
  v_ravi_stock integer[] := array[5, 12, 10, 4, 22, 6, 9, 8, 6, 3];
  v_peth_stock integer[] := array[0, 18, 14, 5, 7, 8, 5, 10, 2, 0];
begin
  -- 1. Seed six synthetic email-confirmed accounts (2 buyers, 2 independent shopkeepers, 2 independent suppliers)
  for v_user in
    select * from (values
      (v_buyer1, 'buyer1@samatva.local', 'Meera Deshmukh'),
      (v_buyer2, 'buyer2@samatva.local', 'Rohan Kulkarni'),
      (v_asha_user, 'asha@samatva.local', 'Asha Patil'),
      (v_ravi_user, 'ravi@samatva.local', 'Ravi Joshi'),
      (v_sahyadri_user, 'sahyadri@samatva.local', 'Suresh Pawar'),
      (v_deccan_user, 'deccan@samatva.local', 'Nitin Kale')
    ) as t(id, email, name)
  loop
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user
    )
    values (
      '00000000-0000-0000-0000-000000000000',
      v_user.id,
      'authenticated',
      'authenticated',
      v_user.email,
      v_pw,
      now(),
      '', '', '', '',
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('display_name', v_user.name),
      now(), now(), false
    )
    on conflict (id) do nothing;

    insert into auth.identities (
      id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
    )
    values (
      gen_random_uuid(),
      v_user.id,
      jsonb_build_object('sub', v_user.id::text, 'email', v_user.email, 'email_verified', true, 'phone_verified', false),
      'email',
      v_user.id::text,
      now(), now(), now()
    )
    on conflict (provider_id, provider) do nothing;
  end loop;

  -- 2. Ten exact catalog pack variants matching lib/market.ts
  insert into public.catalog_variants (sku, code, name_en, unit_label, name_mr, name_hi, aliases, sort_order)
  values
    (0, 'paneer-200g', 'Paneer', '200 g', 'पनीर', 'पनीर', array['paneer', 'पनीर'], 0),
    (1, 'tomatoes-500g', 'Tomatoes', '500 g', 'टोमॅटो', 'टमाटर', array['tomato', 'tomatoes', 'टोमॅटो', 'टमाटर'], 1),
    (2, 'onions-500g', 'Onions', '500 g', 'कांदे', 'प्याज़', array['onion', 'onions', 'कांदे', 'प्याज', 'प्याज़'], 2),
    (3, 'coriander-1bunch', 'Coriander', '1 bunch', 'कोथिंबीर', 'धनिया', array['coriander', 'कोथिंबीर', 'धनिया'], 3),
    (4, 'potatoes-1kg', 'Potatoes', '1 kg', 'बटाटे', 'आलू', array['potato', 'potatoes', 'बटाटे', 'आलू'], 4),
    (5, 'peas-250g', 'Green peas', '250 g', 'मटार', 'मटर', array['green peas', 'peas', 'मटार', 'मटर'], 5),
    (6, 'garam-masala-50g', 'Garam masala', '50 g', 'गरम मसाला', 'गरम मसाला', array['garam masala', 'गरम मसाला'], 6),
    (7, 'sunflower-oil-1l', 'Sunflower oil', '1 L', 'तेल', 'तेल', array['sunflower oil', 'तेल', 'सूर्यफूल तेल', 'सूरजमुखी तेल'], 7),
    (8, 'tea-125g', 'Tea · small', '125 g', 'चहा १२५ ग्रॅम', 'चाय १२५ ग्राम', array['tea', 'चहा', 'चाय'], 8),
    (9, 'tea-250g', 'Tea · regular', '250 g', 'चहा २५० ग्रॅम', 'चाय २५० ग्राम', array['tea', 'चहा', 'चाय'], 9)
  on conflict (sku) do nothing;

  -- 3. Organizations (3 shops matching lib/market.ts + 2 independent suppliers)
  insert into public.organizations (id, kind, slug, name, locality, created_by)
  values
    (v_asha_org, 'shop', 'asha-kirana', 'Asha Kirana', 'Kothrud, Pune', v_asha_user),
    (v_ravi_org, 'shop', 'ravi-stores', 'Ravi Stores', 'Kothrud, Pune', v_ravi_user),
    (v_peth_org, 'shop', 'peth-fresh', 'Peth Fresh', 'Karve Road, Pune', null),
    (v_sahyadri_org, 'supplier', 'sahyadri-traders', 'Sahyadri Traders', 'Market Yard, Pune', v_sahyadri_user),
    (v_deccan_org, 'supplier', 'deccan-wholesale', 'Deccan Wholesale', 'Gultekdi, Pune', v_deccan_user)
  on conflict (id) do nothing;

  -- 4. Strictly isolated owner memberships
  insert into public.memberships (organization_id, user_id, role, status, granted_by)
  values
    (v_asha_org, v_asha_user, 'owner', 'active', v_asha_user),
    (v_ravi_org, v_ravi_user, 'owner', 'active', v_ravi_user),
    (v_sahyadri_org, v_sahyadri_user, 'owner', 'active', v_sahyadri_user),
    (v_deccan_org, v_deccan_user, 'owner', 'active', v_deccan_user)
  on conflict (organization_id, user_id) do nothing;

  -- 5. Shop and supplier records
  insert into public.shops (organization_id, distance_meters, delivery_window_label, route_cost_paise, free_group_threshold)
  values
    (v_asha_org, 400, '2–4 pm', 3000, 3),
    (v_ravi_org, 700, '3–5 pm', 3000, 3),
    (v_peth_org, 1100, '1–3 pm', 3000, 3)
  on conflict (organization_id) do nothing;

  insert into public.suppliers (organization_id, city)
  values
    (v_sahyadri_org, 'Pune'),
    (v_deccan_org, 'Pune')
  on conflict (organization_id) do nothing;

  -- 6. Isolated shop-supplier links:
  --    Asha Kirana <-> Sahyadri Traders
  --    Ravi Stores <-> Deccan Wholesale
  insert into public.shop_supplier_links (shop_org_id, supplier_org_id, status)
  values
    (v_asha_org, v_sahyadri_org, 'active'),
    (v_ravi_org, v_deccan_org, 'active')
  on conflict (shop_org_id, supplier_org_id) do nothing;

  -- 7. Delivery slots matching lib/market.ts parity (explicit Asia/Kolkata business date!)
  insert into public.delivery_slots (shop_org_id, slot_key, slot_date, window_label, capacity, reserved_count, seed_peer_count, route_cost_paise, free_group_threshold)
  values
    (v_asha_org, 'today-slot', private.business_date(), '2–4 pm', 5, 0, 2, 3000, 3),
    (v_ravi_org, 'today-slot', private.business_date(), '3–5 pm', 4, 0, 0, 3000, 3),
    (v_peth_org, 'today-slot', private.business_date(), '1–3 pm', 3, 0, 1, 3000, 3)
  on conflict (shop_org_id, slot_key) do nothing;

  -- 8. Offers & opening stock balances + append-only opening movement entries
  for v_sku in 0..9 loop
    insert into public.shop_offers (shop_org_id, sku, retail_price_paise, active)
    values
      (v_asha_org, v_sku, v_asha_prices[v_sku + 1], true),
      (v_ravi_org, v_sku, v_ravi_prices[v_sku + 1], true),
      (v_peth_org, v_sku, v_peth_prices[v_sku + 1], true)
    on conflict (shop_org_id, sku) do nothing;

    insert into public.stock_balances (shop_org_id, sku, on_hand, reserved, held, last_confirmed_at)
    values
      (v_asha_org, v_sku, v_asha_stock[v_sku + 1], 0, 0, now()),
      (v_ravi_org, v_sku, v_ravi_stock[v_sku + 1], 0, 0, now()),
      (v_peth_org, v_sku, v_peth_stock[v_sku + 1], 0, 0, now())
    on conflict (shop_org_id, sku) do nothing;

    if not exists (
      select 1 from public.inventory_movements
      where shop_org_id = v_asha_org and sku = v_sku and movement_type = 'opening_seed'
    ) then
      insert into public.inventory_movements (
        shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
        on_hand_after, reserved_after, held_after, reference_type, note
      )
      values
        (v_asha_org, v_sku, 'opening_seed', v_asha_stock[v_sku + 1], 0, 0, v_asha_stock[v_sku + 1], 0, 0, 'seed', 'Initial synthetic seed balance'),
        (v_ravi_org, v_sku, 'opening_seed', v_ravi_stock[v_sku + 1], 0, 0, v_ravi_stock[v_sku + 1], 0, 0, 'seed', 'Initial synthetic seed balance'),
        (v_peth_org, v_sku, 'opening_seed', v_peth_stock[v_sku + 1], 0, 0, v_peth_stock[v_sku + 1], 0, 0, 'seed', 'Initial synthetic seed balance');
    end if;
  end loop;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Phase 5 Universal Commerce synthetic seed (preserves grocery stock 0-9 untouched!)
-- Adds: Stationery (Kiran Stationery + Deccan Paper Co.), Services (Pune Bindery Studio),
--       Restaurant procurement (Sahyadri Kitchen), Construction (Kothrud BuildSupply).
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare
  v_kiran_user uuid := '00000000-0000-4000-a000-000000000031';
  v_paper_user uuid := '00000000-0000-4000-a000-000000000032';
  v_bind_user uuid := '00000000-0000-4000-a000-000000000033';
  v_kitch_user uuid := '00000000-0000-4000-a000-000000000034';
  v_build_user uuid := '00000000-0000-4000-a000-000000000035';

  v_kiran_org uuid := '30000000-0000-4000-a000-000000000001';
  v_paper_org uuid := '30000000-0000-4000-a000-000000000002';
  v_bind_org uuid := '30000000-0000-4000-a000-000000000003';
  v_kitch_org uuid := '30000000-0000-4000-a000-000000000004';
  v_build_org uuid := '30000000-0000-4000-a000-000000000005';

  v_pw text := extensions.crypt('SamatvaLocal#2026', extensions.gen_salt('bf'));
  v_user record;
  v_cat_stat uuid;
  v_cat_const uuid;
  v_cat_rest uuid;
  v_cat_svc uuid;
  v_p_nb uuid;
  v_p_bind uuid;
  v_p_rice uuid;
  v_p_cement uuid;
begin
  for v_user in
    select * from (values
      (v_kiran_user, 'kiran@samatva.local', 'Kiran Deshpande'),
      (v_paper_user, 'deccanpaper@samatva.local', 'Ajay Kulkarni'),
      (v_bind_user, 'bindery@samatva.local', 'Neha Gokhale'),
      (v_kitch_user, 'kitchen@samatva.local', 'Vikram Shinde'),
      (v_build_user, 'buildsupply@samatva.local', 'Prakash Jadhav')
    ) as t(id, email, name)
  loop
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user
    )
    values (
      '00000000-0000-0000-0000-000000000000', v_user.id, 'authenticated', 'authenticated',
      v_user.email, v_pw, now(), '', '', '', '',
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('display_name', v_user.name), now(), now(), false
    )
    on conflict (id) do nothing;

    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    )
    values (
      v_user.id, v_user.id, v_user.id::text,
      jsonb_build_object('sub', v_user.id::text, 'email', v_user.email, 'email_verified', true),
      'email', now(), now(), now()
    )
    on conflict (provider, provider_id) do nothing;

    insert into public.profiles (id, display_name)
    values (v_user.id, v_user.name)
    on conflict (id) do nothing;
  end loop;

  insert into public.organizations (id, kind, slug, name, locality, capabilities, created_by)
  values
    (v_kiran_org, 'shop', 'kiran-stationery', 'Kiran Stationery', 'Kothrud, Pune', array['sell_retail','procure','buy'], v_kiran_user),
    (v_paper_org, 'supplier', 'deccan-paper-co', 'Deccan Paper Co.', 'Pune', array['sell_wholesale','buy'], v_paper_user),
    (v_bind_org, 'shop', 'pune-bindery-studio', 'Pune Bindery Studio', 'Kothrud, Pune', array['service_provider','buy'], v_bind_user),
    (v_kitch_org, 'shop', 'sahyadri-kitchen', 'Sahyadri Kitchen', 'Baner, Pune', array['procure','sell_retail','buy'], v_kitch_user),
    (v_build_org, 'shop', 'kothrud-buildsupply', 'Kothrud BuildSupply', 'Kothrud, Pune', array['sell_retail','sell_wholesale','procure','buy'], v_build_user)
  on conflict (id) do nothing;

  insert into public.memberships (organization_id, user_id, role, status, granted_by)
  values
    (v_kiran_org, v_kiran_user, 'owner', 'active', v_kiran_user),
    (v_paper_org, v_paper_user, 'owner', 'active', v_paper_user),
    (v_bind_org, v_bind_user, 'owner', 'active', v_bind_user),
    (v_kitch_org, v_kitch_user, 'owner', 'active', v_kitch_user),
    (v_build_org, v_build_user, 'owner', 'active', v_build_user)
  on conflict (organization_id, user_id) do nothing;

  insert into public.shops (organization_id, distance_meters, delivery_window_label, accepting_orders)
  values
    (v_kiran_org, 500, 'Sat 10 am–1 pm', true),
    (v_bind_org, 650, 'Sat 11 am–5 pm', true),
    (v_kitch_org, 1800, '12–2 pm', true),
    (v_build_org, 1200, '8 am–5 pm', true)
  on conflict (organization_id) do nothing;

  insert into public.suppliers (organization_id, city, accepting_orders)
  values
    (v_paper_org, 'Pune', true),
    (v_build_org, 'Pune', true)
  on conflict (organization_id) do nothing;

  insert into public.shop_supplier_links (shop_org_id, supplier_org_id, status)
  values
    (v_kiran_org, v_paper_org, 'active')
  on conflict (shop_org_id, supplier_org_id) do nothing;

  insert into public.delivery_slots (shop_org_id, slot_key, slot_date, window_label, capacity, reserved_count, seed_peer_count, route_cost_paise, free_group_threshold)
  values
    (v_kiran_org, 'today-slot', private.business_date(), 'Sat 10 am–1 pm', 6, 0, 0, 0, 1)
  on conflict (shop_org_id, slot_key) do nothing;

  select id into v_cat_stat from public.catalog_categories where slug = 'stationery';
  select id into v_cat_const from public.catalog_categories where slug = 'construction';
  select id into v_cat_rest from public.catalog_categories where slug = 'restaurant';
  select id into v_cat_svc from public.catalog_categories where slug = 'services';

  insert into public.catalog_products (slug, category_id, item_kind, name_en, name_mr, name_hi, description)
  values
    ('a5-ruled-notebook-100p', v_cat_stat, 'product', 'A5 ruled notebook', 'A5 रेघी वही', 'A5 रूलिंग नोटबुक', '100 pages ruled A5 notebook'),
    ('document-binding-service', v_cat_svc, 'service', 'Document spiral binding', 'कागदपत्र बाइंडिंग सेवा', 'दस्तावेज़ बाइंडिंग सेवा', 'Spiral & thermal binding per set'),
    ('basmati-rice-bulk-5kg', v_cat_rest, 'product', 'Basmati rice (kitchen pack)', 'बासमती तांदूळ', 'बासमती चावल', 'Long-grain restaurant procurement pack'),
    ('opc-53-cement-50kg', v_cat_const, 'product', 'OPC 53 Grade Cement', 'सिमेंट OPC 53', 'सीमेंट OPC 53', '50 kg structural grade bag')
  on conflict (slug) do nothing;

  select id into v_p_nb from public.catalog_products where slug = 'a5-ruled-notebook-100p';
  select id into v_p_bind from public.catalog_products where slug = 'document-binding-service';
  select id into v_p_rice from public.catalog_products where slug = 'basmati-rice-bulk-5kg';
  select id into v_p_cement from public.catalog_products where slug = 'opc-53-cement-50kg';

  -- SKUs 10..14 (beyond historical 0..9 grocery range!)
  insert into public.catalog_variants (sku, code, product_id, item_kind, name_en, unit_label, pack_spec, name_mr, name_hi, aliases, sort_order, base_unit_qty, attributes)
  values
    (10, 'a5-notebook-unit', v_p_nb, 'product', 'A5 ruled notebook', '1 unit (100 pages)', '100 pages · single', 'A5 वही (100 पाने)', 'A5 नोटबुक (100 पन्ने)', array['notebook','vahi','wahi','ruled','a5','100 pages','copy'], 10, 1, '{"size":"A5","pages":100,"ruling":"ruled"}'::jsonb),
    (14, 'a5-notebook-carton-12', v_p_nb, 'product', 'A5 ruled notebook', '1 carton of 12', '12 × 100-page units', 'A5 वही कार्टन (12 नग)', 'A5 नोटबुक कार्टन (12 पीस)', array['notebook carton','12 pack notebook'], 14, 12, '{"size":"A5","pages":100,"ruling":"ruled","units_per_carton":12}'::jsonb),
    (11, 'document-spiral-binding', v_p_bind, 'service', 'Document spiral binding', 'service', 'per document set', 'कागदपत्र बाइंडिंग', 'दस्तावेज़ बाइंडिंग', array['binding','spiral binding','print binding'], 11, 1, '{"turnaround":"same day","format":"A4/A5"}'::jsonb),
    (12, 'basmati-rice-5kg', v_p_rice, 'product', 'Basmati rice (kitchen pack)', '5 kg bag', '5 kg bulk bag', 'बासमती तांदूळ 5 kg', 'बासमती चावल 5 kg', array['basmati','rice','kitchen rice','bulk rice'], 12, 5000, '{"grade":"aged long grain","bag_kg":5}'::jsonb),
    (13, 'opc53-cement-50kg', v_p_cement, 'product', 'OPC 53 Grade Cement', '50 kg bag', 'OPC 53 · 50 kg', 'सिमेंट OPC 53 (50 kg)', 'सीमेंट OPC 53 (50 kg)', array['cement','opc 53','50 kg cement','building'], 13, 50000, '{"grade":"OPC 53","bag_kg":50}'::jsonb)
  on conflict (sku) do nothing;

  insert into public.unit_conversions (product_id, from_variant_sku, to_variant_sku, multiplier, label, approved_by_org_id)
  values (v_p_nb, 14, 10, 12, '1 carton of 12 = 12 individual A5 ruled notebooks', v_kiran_org)
  on conflict (from_variant_sku, to_variant_sku) do nothing;

  -- Kiran Stationery: 18 available A5 notebooks @ ₹45 retail!
  insert into public.shop_offers (shop_org_id, sku, retail_price_paise, active)
  values
    (v_kiran_org, 10, 4500, true),
    (v_kitch_org, 12, 65000, true),
    (v_build_org, 13, 41000, true)
  on conflict (shop_org_id, sku) do nothing;

  insert into public.stock_balances (shop_org_id, sku, on_hand, reserved, held, last_confirmed_at)
  values
    (v_kiran_org, 10, 18, 0, 0, now()),
    (v_kitch_org, 12, 6, 0, 0, now()),
    (v_build_org, 13, 40, 0, 0, now())
  on conflict (shop_org_id, sku) do nothing;

  if not exists (select 1 from public.inventory_movements where shop_org_id = v_kiran_org and sku = 10 and movement_type = 'opening_seed') then
    insert into public.inventory_movements (shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta, on_hand_after, reserved_after, held_after, reference_type, note)
    values (v_kiran_org, 10, 'opening_seed', 18, 0, 0, 18, 0, 0, 'opening_seed', 'Synthetic opening stock: 18 A5 notebooks');
  end if;
  if not exists (select 1 from public.inventory_movements where shop_org_id = v_kitch_org and sku = 12 and movement_type = 'opening_seed') then
    insert into public.inventory_movements (shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta, on_hand_after, reserved_after, held_after, reference_type, note)
    values (v_kitch_org, 12, 'opening_seed', 6, 0, 0, 6, 0, 0, 'opening_seed', 'Synthetic restaurant rice stock');
  end if;
  if not exists (select 1 from public.inventory_movements where shop_org_id = v_build_org and sku = 13 and movement_type = 'opening_seed') then
    insert into public.inventory_movements (shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta, on_hand_after, reserved_after, held_after, reference_type, note)
    values (v_build_org, 13, 'opening_seed', 40, 0, 0, 40, 0, 0, 'opening_seed', 'Synthetic cement stock');
  end if;

  -- Strictly private wholesale offer (Deccan Paper Co. -> Kiran Stationery: ₹30/unit, carton of 12 = ₹360)
  insert into public.wholesale_offers (supplier_org_id, sku, pack_label, units_per_pack, unit_price_paise, moq_packs, active)
  values (v_paper_org, 10, '1 carton of 12', 12, 3000, 1, true)
  on conflict (supplier_org_id, sku) do nothing;

  -- Service listing (Pune Bindery Studio — ZERO stock_balances or inventory_movements!)
  if not exists (select 1 from public.service_listings where provider_org_id = v_bind_org and variant_sku = 11) then
    insert into public.service_listings (
      provider_org_id, category_id, variant_sku, title, description,
      scope_text, service_area, timing_label, indicative_price_paise, quote_required, active
    )
    values (
      v_bind_org, v_cat_svc, 11, 'Document spiral binding',
      'Clean A4/A5 spiral or thermal binding for reports, notes and portfolios.',
      'Up to 200 pages per bound copy; soft clear cover included',
      'Kothrud, Pune', 'Saturday 11 am–5 pm', 6000, true, true
    );
  end if;

  perform private.sync_availability_projection(v_kiran_org, 10);
  perform private.sync_availability_projection(v_kitch_org, 12);
  perform private.sync_availability_projection(v_build_org, 13);
end $$;
