import sanitizeHtml from 'sanitize-html';

export function sanitizeAnnouncement(value?: string | null) {
  if (!value?.trim()) return null;

  const html = sanitizeHtml(value.trim(), {
    allowedTags: ['a', 'b', 'br', 'div', 'em', 'i', 'p', 's', 'small', 'span', 'strong', 'u'],
    allowedAttributes: { a: ['href', 'title'] },
    allowedSchemes: ['https', 'http', 'mailto', 'tel'],
    allowProtocolRelative: false,
  });

  // Keep an empty editor paragraph or stripped content from leaving a blank bar.
  return html.replace(/<[^>]*>|&nbsp;/g, '').trim() ? html : null;
}
