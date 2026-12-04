/// <reference types="astro/client" />
/// <reference types="@cloudflare/workers-types" />

declare module 'cloudflare:workers' {
  export const env: import('@blog/api').ApiBindings & {
    ASSETS?: Fetcher;
  };
}

declare namespace App {
  interface Locals {
    snapshot: import('@blog/contracts').PublishedSnapshot;
  }
}
