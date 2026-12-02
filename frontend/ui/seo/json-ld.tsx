/**
 * Structured data goes in the document head-adjacent markup, never in a visual
 * layer: it describes what the page already renders, never content a crawler
 * cannot see. `value` is always built from data the page loaded itself.
 */
export function SeoJsonLd({ value }: { value: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(value) }}
    />
  );
}
