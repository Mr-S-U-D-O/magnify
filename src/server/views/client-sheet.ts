/**
 * Magnify Leads Sheet & Collapsible Top Intake (`#/sheet`) — thin assembler
 * combining CSV preview, table/pagination, and 2-step email modal modules.
 */
import { DASHBOARD_SHEET_CSV_JS } from "./sheet/csv-preview.js";
import { DASHBOARD_SHEET_MODAL_JS } from "./sheet/sheet-email-modal.js";
import { DASHBOARD_SHEET_TABLE_JS } from "./sheet/sheet-table.js";

export const DASHBOARD_SHEET_JS = [
  DASHBOARD_SHEET_CSV_JS,
  DASHBOARD_SHEET_MODAL_JS,
  DASHBOARD_SHEET_TABLE_JS,
].join("\n");
