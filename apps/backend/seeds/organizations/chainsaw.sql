INSERT OR IGNORE INTO locations (
  id, organization_id, name, address, created_at, updated_at
) VALUES
  (
    '00000000-0000-4000-8000-000000000003',
    '00000000-0000-4000-8000-000000000001',
    'Main Floor',
    '88 Jalan Bangsar, Kuala Lumpur',
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  );

INSERT OR IGNORE INTO members (
  id, organization_id, user_id, name, email, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000041',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000028',
  'Patrick Ng',
  'patrick@example.com',
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO programs (
  id, organization_id, location_id, name, description, kind,
  capacity, duration_minutes, published, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000006',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000003',
  'Morning Muay Thai',
  'Pad work and conditioning for all levels.',
  'group_class',
  16,
  60,
  1,
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO program_hosts (
  id, organization_id, program_id, organization_membership_id, position, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000007',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000006',
  '00000000-0000-4000-8000-000000000034',
  0,
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO occurrences (
  id, organization_id, program_id, starts_at, ends_at, capacity, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000008',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000006',
  strftime('%Y-%m-%dT01:00:00.000Z', 'now', '+1 day'),
  strftime('%Y-%m-%dT02:00:00.000Z', 'now', '+1 day'),
  16,
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO products (
  id, organization_id, name, description, kind, published, position, program_id, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000009',
  '00000000-0000-4000-8000-000000000001',
  'All-Access Membership',
  'Unlimited open gym and group classes.',
  'membership',
  1,
  0,
  NULL,
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO product_variants (
  id, organization_id, product_id, name, position, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000010',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000009',
  NULL,
  0,
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO product_benefits (
  id, organization_id, product_id, variant_id, location_id, kind, name,
  usage_limit, program_ids, program_kind, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000009',
  '00000000-0000-4000-8000-000000000010',
  NULL,
  'program_access',
  'Group classes',
  NULL,
  '[]',
  'group_class',
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO prices (
  id, organization_id, product_id, variant_id, label, amount_minor, currency,
  duration_days, available, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000012',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000009',
  '00000000-0000-4000-8000-000000000010',
  '30 days',
  19900,
  'MYR',
  30,
  1,
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO products (
  id, organization_id, name, description, kind, published, position, program_id, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000013',
  '00000000-0000-4000-8000-000000000001',
  'Morning Muay Thai Drop-in',
  NULL,
  'ticket',
  1,
  1,
  '00000000-0000-4000-8000-000000000006',
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO product_variants (
  id, organization_id, product_id, name, position, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000014',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000013',
  NULL,
  0,
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO product_benefits (
  id, organization_id, product_id, variant_id, location_id, kind, name,
  usage_limit, program_ids, program_kind, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000016',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000013',
  '00000000-0000-4000-8000-000000000014',
  '00000000-0000-4000-8000-000000000003',
  'program_access',
  'Entry to Morning Muay Thai',
  1,
  '["00000000-0000-4000-8000-000000000006"]',
  NULL,
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO prices (
  id, organization_id, product_id, variant_id, label, amount_minor, currency,
  duration_days, available, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000015',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000013',
  '00000000-0000-4000-8000-000000000014',
  'Single drop-in',
  4500,
  'MYR',
  NULL,
  1,
  '2026-12-01T00:00:00.000Z',
  '2026-12-01T00:00:00.000Z'
);
