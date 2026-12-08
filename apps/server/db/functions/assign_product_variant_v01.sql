CREATE OR REPLACE FUNCTION assign_product_variant()
RETURNS trigger AS $$
BEGIN
  IF NEW.variant_id IS NULL THEN
    SELECT id INTO NEW.variant_id FROM product_variants
      WHERE product_id = NEW.product_id AND organization_id = NEW.organization_id AND archived_at IS NULL
      ORDER BY position, created_at
      LIMIT 1;
    IF NEW.variant_id IS NULL THEN
      INSERT INTO product_variants (organization_id, product_id, position, created_at, updated_at)
        VALUES (NEW.organization_id, NEW.product_id, 0, now(), now())
        RETURNING id INTO NEW.variant_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
