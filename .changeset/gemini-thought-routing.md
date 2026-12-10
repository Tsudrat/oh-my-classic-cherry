---
'@cherrystudio/ai-core': patch
'@cherrystudio/ai-sdk-provider': patch
---

Route Gemini thought summaries marked with `extra_content.google.thought` on OpenAI-compatible endpoints into reasoning output instead of visible answer text, covering Cloudflare AI Gateway-style streaming and non-streaming responses.
