/**
 * Approximate district headquarters coordinates for the 20 districts of Jammu & Kashmir.
 * Used only as a fallback search origin when the patient does not share device location — the catalogue API
 * carries no coordinates. Results are ranked from this point, so distances are approximate.
 */
export const DISTRICT_CENTROIDS: Record<string, { lat: number; lon: number }> = {
  'JK-JMU': { lat: 32.7266, lon: 74.8570 },
  'JK-SMB': { lat: 32.5625, lon: 75.1199 },
  'JK-KTH': { lat: 32.3863, lon: 75.5173 },
  'JK-UDH': { lat: 32.9160, lon: 75.1416 },
  'JK-RSI': { lat: 33.0809, lon: 74.8326 },
  'JK-DDA': { lat: 33.1458, lon: 75.5480 },
  'JK-KTW': { lat: 33.3116, lon: 75.7662 },
  'JK-RMB': { lat: 33.2420, lon: 75.2383 },
  'JK-RJR': { lat: 33.3760, lon: 74.3122 },
  'JK-PNC': { lat: 33.7728, lon: 74.0927 },
  'JK-SGR': { lat: 34.0837, lon: 74.7973 },
  'JK-BDG': { lat: 34.0150, lon: 74.7170 },
  'JK-ANT': { lat: 33.7311, lon: 75.1487 },
  'JK-PLW': { lat: 33.8716, lon: 74.8946 },
  'JK-SPN': { lat: 33.7170, lon: 74.8340 },
  'JK-KLG': { lat: 33.6450, lon: 75.0190 },
  'JK-GBL': { lat: 34.2268, lon: 74.7743 },
  'JK-BRM': { lat: 34.1980, lon: 74.3636 },
  'JK-BDP': { lat: 34.4170, lon: 74.6430 },
  'JK-KPW': { lat: 34.5262, lon: 74.2546 },
};

/** Default map centre (roughly the middle of the Union Territory). */
export const JK_CENTRE = { lat: 33.45, lon: 74.9 };
