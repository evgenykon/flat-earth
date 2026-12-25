import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const argumentsSchema = z.object({
  title: z.string(),
  claim: z.string().optional(),
  argument: z.string().optional(),
  thesis: z.string().optional(),
  category: z.string().optional(),
  order: z.number().optional(),
});

const makeCollection = (base: string) =>
  defineCollection({
    loader: glob({ pattern: '**/*.md', base }),
    schema: argumentsSchema,
  });

const light = makeCollection('./src/content/ru/light');
const dark = makeCollection('./src/content/ru/dark');
const enLight = makeCollection('./src/content/en/light');
const enDark = makeCollection('./src/content/en/dark');

export const collections = { light, dark, enLight, enDark };
