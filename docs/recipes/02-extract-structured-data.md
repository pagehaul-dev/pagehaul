# Extract Structured Data from a Product Page

> Pull specific fields from a page using CSS selectors, returned as JSON.

## Prerequisites

- pagehaul installed ([install](../../README.md#-install))
- Know the CSS selectors for the fields you want

## Step 1: Extract fields

```bash
pagehaul extract https://example.com/products/widget \
  --extract='title=h1|text,price=.price|text,description=meta[name=description]|content,image=img.hero|src'
```

**Expected output:**

```json
{
  "fields": {
    "title": { "value": "Widget Pro", "selector": "h1|text", "offset": 0 },
    "price": { "value": "$29.99", "selector": ".price|text", "offset": 152 },
    "description": { "value": "The best widget money can buy.", "selector": "meta[name=description]|content", "offset": 0 },
    "image": { "value": "https://example.com/img/hero.jpg", "selector": "img.hero|src", "offset": 340 }
  },
  "meta": {
    "url": "https://example.com/products/widget",
    "fieldCount": 4
  }
}
```

The spec format is `field=selector|attribute`:
- `|text` — inner text content
- `|html` — inner HTML
- `|href`, `|src`, `|content`, etc. — any element attribute
- Multiple fields separated by commas

## Variations

```bash
# Extract links from a blog post
pagehaul extract https://example.com/blog/post-1 \
  --extract='title=h1|text,body=article|html,author=.author|text'

# Extract table data
pagehaul extract https://example.com/data \
  --extract='headers=table th|text,rows=table td|text'

# Use in a script — pipe JSON to jq
pagehaul extract https://example.com --extract='title=h1|text' | jq '.fields.title.value'
```

## Learn more

- [docs/ADVANCED-USAGE.md](../ADVANCED-USAGE.md) — extraction patterns
