CREATE TRIGGER prices_assign_variant
  BEFORE INSERT ON prices
  FOR EACH ROW EXECUTE FUNCTION assign_product_variant();
