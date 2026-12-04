import { apiApp, type ApiBindings } from '@blog/api';
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

export const ALL: APIRoute = ({ request, locals }) =>
  apiApp.fetch(request, env as unknown as ApiBindings, locals.cfContext);
