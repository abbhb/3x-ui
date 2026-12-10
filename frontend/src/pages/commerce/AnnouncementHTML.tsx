import { useMemo } from 'react';
import DOMPurify from 'dompurify';
import './AnnouncementHTML.css';

const tags = [
  'div',
  'p',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'blockquote',
  'ul',
  'ol',
  'li',
  'pre',
  'code',
  'table',
  'caption',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'a',
  'img',
];

export default function AnnouncementHTML({ html }: { html: string }) {
  const content = useMemo(
    () =>
      DOMPurify.sanitize(html, {
        ALLOWED_TAGS: tags,
        ALLOWED_ATTR: ['href', 'title', 'rel', 'src', 'alt'],
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false,
      }),
    [html],
  );
  return <div className="announcement-html" dangerouslySetInnerHTML={{ __html: content }} />;
}
