import type {
  PublishedMomentEntry,
  PublishedPostEntry,
  PublishedSnapshot,
  SnapshotHeading,
} from '@blog/contracts';
import { defaultLocale, locales, type Locale } from '../i18n/locales';
import { stripLocale } from '../i18n/ui';

export type EdgePost = {
  id: string;
  locale: string;
  renderedHtml: string;
  headings: SnapshotHeading[];
  data: {
    translationKey: string;
    title: string;
    description: string;
    pubDate: Date;
    updatedDate: Date;
    heroImage: string | null;
    category: { name: string; slug: string } | null;
    tags: { name: string; slug: string }[];
  };
};

export type EdgeMoment = {
  id: string;
  locale: string;
  renderedHtml: string;
  data: {
    date: Date;
    location: string | null;
    images: { src: string; alt: string }[];
  };
};

function toEdgePost(entry: PublishedPostEntry): EdgePost {
  return {
    id: entry.id,
    locale: entry.locale,
    renderedHtml: entry.renderedHtml,
    headings: entry.headings ?? [],
    data: {
      translationKey: entry.translationKey,
      title: entry.title,
      description: entry.description,
      pubDate: new Date(entry.pubDate),
      updatedDate: new Date(entry.updatedDate),
      heroImage: entry.coverUrl,
      category: entry.category,
      tags: entry.tags ?? [],
    },
  };
}

function toEdgeMoment(entry: PublishedMomentEntry): EdgeMoment {
  return {
    id: entry.id,
    locale: entry.locale,
    renderedHtml: entry.renderedHtml,
    data: {
      date: new Date(entry.date),
      location: entry.location,
      images: entry.images ?? [],
    },
  };
}

export function getAllEdgePosts(snapshot: PublishedSnapshot | undefined): EdgePost[] {
  return (snapshot?.posts ?? [])
    .map(toEdgePost)
    .sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
}

export function getLocalePosts(snapshot: PublishedSnapshot | undefined, locale: Locale): EdgePost[] {
  return getAllEdgePosts(snapshot).filter((post) => post.locale === locale);
}

export function getPostBySlug(
  snapshot: PublishedSnapshot | undefined,
  locale: Locale,
  slug: string,
): EdgePost | undefined {
  return getAllEdgePosts(snapshot).find(
    (post) => post.locale === locale && post.data.translationKey === slug,
  );
}

export function getLocaleMoments(snapshot: PublishedSnapshot | undefined, locale: Locale): EdgeMoment[] {
  return (snapshot?.moments ?? [])
    .filter((item) => item.locale === locale)
    .map(toEdgeMoment)
    .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
}

export function getAvailableLocalesForPath(
  snapshot: PublishedSnapshot | undefined,
  rawPathname: string,
): Set<string> {
  const pathname = stripLocale(rawPathname);
  const categorySlug = pathname.match(/^\/blog\/category\/([^/]+)\/?$/)?.[1];
  const tagSlug = pathname.match(/^\/blog\/tag\/([^/]+)\/?$/)?.[1];
  const postSlug = !categorySlug && !tagSlug ? pathname.match(/^\/blog\/([^/]+)\/?$/)?.[1] : undefined;
  const posts = snapshot?.posts ?? [];

  if (categorySlug) {
    const target = decodeURIComponent(categorySlug);
    return new Set(posts.filter((p) => p.category?.slug === target).map((p) => p.locale));
  }
  if (tagSlug) {
    const target = decodeURIComponent(tagSlug);
    return new Set(posts.filter((p) => p.tags?.some((t) => t.slug === target)).map((p) => p.locale));
  }
  if (postSlug) {
    const target = decodeURIComponent(postSlug);
    return new Set(posts.filter((p) => p.translationKey === target).map((p) => p.locale));
  }
  return new Set(locales.length > 0 ? locales : [defaultLocale]);
}
