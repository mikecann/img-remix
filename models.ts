// Which image models to use. The list comes from OpenRouter each run, so a new
// release is picked up without editing this tool.

// Used only when the live list can't be loaded (offline, OpenRouter down).
export const OFFLINE_MODEL_IDS = [
  'google/gemini-nano-banana-3',
  'google/gemini-nano-banana-2.1',
  'google/gemini-3.1-flash-image',
];

const MODELS_URL = 'https://openrouter.ai/api/v1/models';
const MODELS_TIMEOUT_MS = 5_000;
const MODEL_COUNT = 3;

// The tool uses Google's full image models, where newer has been better. Lite
// models and variants such as ":batch" are left out.
const PROVIDER_PREFIX = 'google/';

export type OpenRouterModel = {
  id: string;
  created?: number;
  architecture?: { modality?: string; output_modalities?: string[] };
};

function hasImageOutput(model: OpenRouterModel): boolean {
  const outputs = model.architecture?.output_modalities;
  if (outputs) return outputs.includes('image');
  return (model.architecture?.modality?.split('->')[1] ?? '').includes('image');
}

function isUsableModel(model: OpenRouterModel): boolean {
  return model.id.startsWith(PROVIDER_PREFIX) && !model.id.includes(':') && !/lite/i.test(model.id) && hasImageOutput(model);
}

// The model to use first, then the ones to fall back to when it is rate-limited.
export function listModelIdsToTry(models: OpenRouterModel[]): string[] {
  const ids = models
    .filter(isUsableModel)
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .slice(0, MODEL_COUNT)
    .map((m) => m.id);
  return ids.length > 0 ? ids : OFFLINE_MODEL_IDS;
}

// Never throws: any failure gives the offline list, so the tool still starts.
export async function fetchModelIdsToTry(fetchFn: typeof fetch = fetch): Promise<string[]> {
  try {
    const res = await fetchFn(MODELS_URL, { signal: AbortSignal.timeout(MODELS_TIMEOUT_MS) });
    if (!res.ok) return OFFLINE_MODEL_IDS;
    const json = await res.json() as { data?: OpenRouterModel[] };
    if (!Array.isArray(json.data)) return OFFLINE_MODEL_IDS;
    return listModelIdsToTry(json.data);
  } catch {
    return OFFLINE_MODEL_IDS;
  }
}
