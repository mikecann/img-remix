import { expect, test } from 'bun:test';
import { OFFLINE_MODEL_IDS, fetchModelIdsToTry, listModelIdsToTry } from '../models';

const image = { output_modalities: ['image', 'text'] };

// A cut of OpenRouter's list from December 2026, oldest first on purpose.
const LIVE = [
  { id: 'google/gemini-2.5-flash-image', created: 100, architecture: image },
  { id: 'google/gemini-3.1-flash-image-preview', created: 200, architecture: image },
  { id: 'google/gemini-3.1-flash-lite-image', created: 300, architecture: image },
  { id: 'google/gemini-nano-banana-2.1', created: 400, architecture: image },
  { id: 'google/gemini-nano-banana-2.1:batch', created: 400, architecture: image },
  { id: 'openai/gpt-6-image', created: 450, architecture: image },
  { id: 'openrouter/auto', created: 460, architecture: image },
  { id: 'google/gemini-nano-banana-3', created: 500, architecture: image },
  { id: 'google/gemini-5-neon', created: 600, architecture: { output_modalities: ['text'] } },
];

test('the newest full Google image model comes first, then the two before it', () => {
  expect(listModelIdsToTry(LIVE)).toEqual([
    'google/gemini-nano-banana-3',
    'google/gemini-nano-banana-2.1',
    'google/gemini-3.1-flash-image-preview',
  ]);
});

test('reads the older modality field too', () => {
  const models = [
    { id: 'google/a-image', created: 1, architecture: { modality: 'text+image->text+image' } },
    { id: 'google/b-text', created: 2, architecture: { modality: 'text->text' } },
  ];
  expect(listModelIdsToTry(models)).toEqual(['google/a-image']);
});

test('a live list with no usable model gives the offline list', () => {
  expect(listModelIdsToTry([{ id: 'openai/gpt-6-image', created: 1, architecture: image }])).toEqual(OFFLINE_MODEL_IDS);
  expect(listModelIdsToTry([])).toEqual(OFFLINE_MODEL_IDS);
});

test('fetchModelIdsToTry asks OpenRouter and returns the live order', async () => {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    return Response.json({ data: LIVE });
  }) as unknown as typeof fetch;
  expect((await fetchModelIdsToTry(fetchFn))[0]).toBe('google/gemini-nano-banana-3');
  expect(urls).toEqual(['https://openrouter.ai/api/v1/models']);
});

test('fetchModelIdsToTry falls back to the offline list when the request fails', async () => {
  const offline = (async () => { throw new Error('no network'); }) as unknown as typeof fetch;
  expect(await fetchModelIdsToTry(offline)).toEqual(OFFLINE_MODEL_IDS);

  const serverError = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
  expect(await fetchModelIdsToTry(serverError)).toEqual(OFFLINE_MODEL_IDS);

  const wrongShape = (async () => Response.json({ choices: [] })) as unknown as typeof fetch;
  expect(await fetchModelIdsToTry(wrongShape)).toEqual(OFFLINE_MODEL_IDS);
});
