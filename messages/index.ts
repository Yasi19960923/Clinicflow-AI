import enCore from "./en/core.json";
import enInsights from "./en/insights.json";
import enCrm from "./en/crm.json";
import enInbox from "./en/inbox.json";
import enScheduling from "./en/scheduling.json";
import enAutomation from "./en/automation.json";
import enAdmin from "./en/admin.json";
import enMarketing from "./en/marketing.json";
import arCore from "./ar/core.json";
import arInsights from "./ar/insights.json";
import arCrm from "./ar/crm.json";
import arInbox from "./ar/inbox.json";
import arScheduling from "./ar/scheduling.json";
import arAutomation from "./ar/automation.json";
import arAdmin from "./ar/admin.json";
import arMarketing from "./ar/marketing.json";

/**
 * Messages are split by area (one JSON file per namespace group) and merged here.
 * `tests/unit/i18n.test.ts` asserts that English and Arabic have identical key sets.
 */
export const MESSAGES = {
  en: { ...enCore, ...enInsights, ...enCrm, ...enInbox, ...enScheduling, ...enAutomation, ...enAdmin, ...enMarketing },
  ar: { ...arCore, ...arInsights, ...arCrm, ...arInbox, ...arScheduling, ...arAutomation, ...arAdmin, ...arMarketing },
} as const;
