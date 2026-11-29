export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

export function safeImageUrl(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(raw)) return raw;
  return '';
}

export function serializeSafePrintHtml(element: HTMLElement): string {
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script, iframe, object, embed, link[rel="import"], base').forEach(node => node.remove());
  clone.querySelectorAll('*').forEach(node => {
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc') {
        node.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href' || name === 'src' || name === 'action' || name === 'formaction') {
        const val = attr.value.trim();
        if (name === 'src' && node.tagName === 'IMG') {
          const cleanImg = safeImageUrl(val);
          if (!cleanImg) node.removeAttribute(attr.name);
          else node.setAttribute(attr.name, cleanImg);
        } else if (/^\s*(?:javascript|vbscript|data:text\/html)/i.test(val)) {
          node.removeAttribute(attr.name);
        }
      }
    }
  });
  return clone.innerHTML;
}
