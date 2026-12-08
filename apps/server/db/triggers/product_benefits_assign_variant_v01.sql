CREATE TRIGGER product_benefits_assign_variant
  BEFORE INSERT ON product_benefits
  FOR EACH ROW EXECUTE FUNCTION assign_product_variant();
