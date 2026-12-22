import 'server-only';

import { cache } from 'react';

import { Banner } from '@/vibes/soul/primitives/banner';
import { client } from '~/client';
import { graphql } from '~/client/graphql';
import { sanitizeAnnouncement } from '~/lib/announcement-banner';

const AnnouncementBannerQuery = graphql(`
  query AnnouncementBannerQuery {
    store {
      metafields(namespace: "custom_site", keys: ["announcement_banner"], first: 1) {
        edges {
          node {
            value
          }
        }
      }
    }
  }
`);

export const getAnnouncementBanner = cache(async () => {
  try {
    const { data } = await client.fetch({
      document: AnnouncementBannerQuery,
      fetchOptions: { next: { revalidate: 60 } },
    });
    const html = sanitizeAnnouncement(data.store.metafields.edges?.[0]?.node.value);

    if (!html) return undefined;

    return {
      id: 'store-announcement',
      hideDismiss: true,
      children: (
        <div
          className="whitespace-pre-line text-balance text-center font-medium [overflow-wrap:anywhere] [&_a]:underline [&_a]:underline-offset-2"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ),
    };
  } catch {
    // An optional announcement must never prevent the storefront from loading.
    // eslint-disable-next-line no-console
    console.error('Unable to load the store announcement.');

    return undefined;
  }
});

// Standalone storefront pages have no navigation header to host the banner.
export async function AnnouncementBanner() {
  const banner = await getAnnouncementBanner();

  return banner ? <Banner {...banner} /> : null;
}
