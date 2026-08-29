import { createZillowConnector, createStreetEasyConnector, createMockConnector, type BulkSourceConnector } from "./source-connector";

/** Real sources are used whenever their credentials are present. Mock data is opt-in only. */
export function getZillowConnector(): BulkSourceConnector | null {
  if (!process.env.APIFY_TOKEN || !process.env.APIFY_ACTOR_ID_ZILLOW) return null;
  return createZillowConnector(process.env.APIFY_ACTOR_ID_ZILLOW, process.env.APIFY_TOKEN);
}

export function getStreetEasyConnector(): BulkSourceConnector | null {
  if (process.env.APIFY_TOKEN && process.env.APIFY_ACTOR_ID_STREETEASY) {
    return createStreetEasyConnector(process.env.APIFY_ACTOR_ID_STREETEASY, process.env.APIFY_TOKEN);
  }
  if (process.env.MOCK_SOURCES === "true") return createMockConnector("StreetEasy");
  return null;
}
