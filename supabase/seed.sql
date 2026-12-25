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

  -- 7. Delivery slots matching lib/market.ts parity
  insert into public.delivery_slots (shop_org_id, slot_key, window_label, capacity, reserved_count, seed_peer_count, route_cost_paise, free_group_threshold)
  values
    (v_asha_org, 'today-slot', '2–4 pm', 5, 0, 2, 3000, 3),
    (v_ravi_org, 'today-slot', '3–5 pm', 4, 0, 0, 3000, 3),
    (v_peth_org, 'today-slot', '1–3 pm', 3, 0, 1, 3000, 3)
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
