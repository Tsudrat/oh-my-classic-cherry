---
'@cherrystudio/ai-core': patch
---

Make the official DeepSeek provider Responses-only. The base DeepSeek provider now resolves Responses models directly, preserving server-side web-search citations and replay metadata without conditional Chat Completions routing.
