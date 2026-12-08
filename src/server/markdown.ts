import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';

const ALLOWED_TAGS = [
	'h2',
	'h3',
	'h4',
	'p',
	'br',
	'ul',
	'ol',
	'li',
	'strong',
	'em',
	'code',
	'pre',
	'blockquote',
	'a',
	'hr',
];

const SAFE_EXTERNAL_URL_RE = /^https?:\/\//i;

// Renderiza Markdown editorial con lista blanca estricta para neutralizar XSS y scripts inline.
export function renderSafeMarkdown(markdown: string): string {
	const rawHtml = marked.parse(markdown ?? '', {
		async: false,
		gfm: true,
		breaks: false,
	});

	return sanitizeHtml(rawHtml, {
		allowedTags: ALLOWED_TAGS,
		allowedAttributes: {
			a: ['href', 'title', 'target', 'rel'],
		},
		allowedSchemes: ['http', 'https', 'mailto'],
		allowProtocolRelative: false,
		disallowedTagsMode: 'discard',
		transformTags: {
			h1: 'h2',
			a: (tagName, attribs) => {
				const href = (attribs.href ?? '').trim();
				if (!href) {
					return { tagName: 'span', attribs: {} };
				}

				const nextAttribs: Record<string, string> = { href };
				if (attribs.title) {
					nextAttribs.title = attribs.title;
				}
				if (SAFE_EXTERNAL_URL_RE.test(href)) {
					nextAttribs.target = '_blank';
					nextAttribs.rel = 'noopener noreferrer';
				}
				return { tagName, attribs: nextAttribs };
			},
		},
	});
}
