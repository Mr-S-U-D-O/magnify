/**
 * Shared Schema.org entity types recognized as valid business/organization
 * identity markup across Health Score, Decision Engine, Evidence Packer, and Audits.
 */
export const ENTITY_SCHEMA_TYPES = new Set<string>([
  "Organization",
  "LocalBusiness",
  "HomeAndConstructionBusiness",
  "Plumber",
  "Electrician",
  "RoofingContractor",
  "HVACBusiness",
  "GeneralContractor",
  "Locksmith",
  "MovingCompany",
  "MedicalBusiness",
  "Dentist",
  "LegalService",
  "AutoRepair",
  "ProfessionalService",
  "Store",
]);

export function hasEntitySchema(schemaTypes: readonly string[] | undefined): boolean {
  if (!Array.isArray(schemaTypes)) return false;
  return schemaTypes.some((t) => ENTITY_SCHEMA_TYPES.has(t));
}
