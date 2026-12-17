/**
 * API Response Schemas for model listing
 * Used exclusively by listModels.ts
 *
 * All object schemas use z.looseObject() to tolerate unknown fields
 * from providers — prevents parse failures when APIs add new fields.
 */
import * as z from 'zod'

// === OpenAI-compatible (also used by OpenRouter, PPIO, etc.) ===

export const OpenAIModelsResponseSchema = z.object({
  data: z.array(
    z.looseObject({
      id: z.string(),
      object: z.string().optional().default('model'),
      created: z.number().optional(),
      owned_by: z.string().optional()
    })
  ),
  object: z.string().optional()
})

export const DeepSeekModelsResponseSchema = z.object({
  data: z.array(
    z.looseObject({
      id: z.string(),
      object: z.string().optional().default('model'),
      owned_by: z
        .string()
        .nullable()
        .optional()
        .transform((value) => value ?? undefined),
      name: z.string().optional(),
      context_window: z.union([z.number(), z.string()]).optional(),
      input_modalities: z.array(z.string()).optional(),
      output_modalities: z.array(z.string()).optional(),
      effort: z
        .looseObject({
          supported_levels: z.array(z.string()),
          default_level: z.string().optional()
        })
        .optional()
    })
  ),
  object: z.string().optional()
})

// === Ollama ===

export const OllamaTagsResponseSchema = z.object({
  models: z.array(
    z.looseObject({
      name: z.string(),
      model: z.string().optional(),
      modified_at: z.string().optional(),
      size: z.number().optional(),
      digest: z.string().optional(),
      capabilities: z.array(z.string()).optional(),
      details: z
        .looseObject({
          parent_model: z.string().optional(),
          format: z.string().optional(),
          family: z.string().optional(),
          families: z
            .array(z.string())
            .nullable()
            .optional()
            .transform((v) => v ?? undefined),
          parameter_size: z.string().optional(),
          quantization_level: z.string().optional()
        })
        .optional()
    })
  )
})

export const OllamaShowResponseSchema = z.looseObject({
  capabilities: z.array(z.string()).optional()
})

// === Gemini ===

export const GeminiModelsResponseSchema = z.object({
  models: z.array(
    z.looseObject({
      name: z.string(),
      displayName: z.string().optional(),
      description: z.string().optional(),
      version: z.string().optional(),
      baseModelId: z.string().optional(),
      inputTokenLimit: z.number().optional(),
      outputTokenLimit: z.number().optional(),
      supportedGenerationMethods: z.array(z.string()).optional()
    })
  ),
  nextPageToken: z.string().optional()
})

// === Anthropic ===

export const AnthropicModelsResponseSchema = z.object({
  data: z.array(
    z.looseObject({
      id: z.string(),
      display_name: z.string().optional(),
      created_at: z.string().optional(),
      type: z.string().optional()
    })
  ),
  has_more: z.boolean().optional().default(false),
  first_id: z.string().nullable().optional(),
  last_id: z.string().nullable().optional()
})

// === Vertex AI Model Garden ===

export const VertexPublisherModelsResponseSchema = z.object({
  publisherModels: z
    .array(
      z.looseObject({
        name: z.string(),
        displayName: z.string().optional(),
        description: z.string().optional(),
        versionId: z.string().optional(),
        launchStage: z.string().optional(),
        versionState: z.string().optional()
      })
    )
    .optional()
    .default([]),
  nextPageToken: z.string().optional()
})

// === GitHub Models ===

export const GitHubModelsResponseSchema = z.array(
  z.looseObject({
    id: z.string(),
    summary: z.string().optional(),
    publisher: z.string().optional(),
    name: z.string().optional(),
    description: z.string().optional(),
    version: z.string().optional()
  })
)

// === Together ===

export const TogetherModelsResponseSchema = z.array(
  z.looseObject({
    id: z.string(),
    display_name: z.string().optional(),
    organization: z.string().optional(),
    description: z.string().optional(),
    context_length: z.number().optional(),
    pricing: z
      .looseObject({
        input: z.number().optional(),
        output: z.number().optional()
      })
      .optional()
  })
)

// === NewAPI (extends OpenAI with endpoint types) ===

export const NewApiModelsResponseSchema = z.object({
  data: z.array(
    z.looseObject({
      id: z.string(),
      object: z.string().optional().default('model'),
      created: z.number().optional(),
      owned_by: z.string().optional(),
      supported_endpoint_types: z
        .array(z.string())
        .nullable()
        .optional()
        .transform((v) => v ?? undefined)
    })
  ),
  object: z.string().optional()
})

// === OVMS (OpenVINO Model Server) ===

export const OVMSConfigResponseSchema = z.record(
  z.string(),
  z.object({
    model_version_status: z
      .array(
        z.looseObject({
          state: z.string(),
          status: z
            .looseObject({
              error_code: z.string().optional(),
              error_message: z.string().optional()
            })
            .optional()
        })
      )
      .optional()
  })
)

// === Vercel AI Gateway (/v3/ai/config) ===

export const VercelGatewayModelsResponseSchema = z.object({
  models: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string().optional(),
      description: z.string().optional(),
      modelType: z.string().optional(),
      specification: z
        .looseObject({
          specificationVersion: z.string().optional(),
          provider: z.string().optional(),
          modelId: z.string().optional(),
          type: z.string().optional()
        })
        .optional()
    })
  )
})

// === Cloudflare AI Gateway catalog ===

export const CloudflareCatalogModelSchema = z.looseObject({
  model_id: z.string(),
  name: z.string().optional(),
  description: z.string().nullable().optional(),
  modality: z.string().optional(),
  author: z.string().optional(),
  request_formats: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((value) => value ?? undefined),
  pricing: z.record(z.string(), z.number()).nullable().optional(),
  metadata: z
    .record(z.string(), z.unknown())
    .nullable()
    .optional()
    .transform((value) =>
      value
        ? Object.fromEntries(
            Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
          )
        : undefined
    ),
  context_length: z
    .number()
    .nullable()
    .optional()
    .transform((value) => value ?? undefined)
})

export const CloudflareCatalogResponseSchema = z.looseObject({
  result: z.array(CloudflareCatalogModelSchema),
  result_info: z
    .looseObject({
      count: z.number().optional(),
      page: z.number().optional(),
      per_page: z.number().optional(),
      total_count: z.number().optional()
    })
    .optional()
})

const CloudflareMarketplacePricingSchema = z.looseObject({
  type: z.string().optional(),
  unit: z.string().optional(),
  cost_usd: z.union([z.string(), z.number()]).optional()
})

const CloudflareMarketplaceModalitySchema = z.looseObject({
  type: z.string().optional(),
  pricing: z.array(CloudflareMarketplacePricingSchema).optional(),
  supported_parameters: z.record(z.string(), z.unknown()).optional()
})

export const CloudflareWorkersModelSchema = z.looseObject({
  id: z.string().optional(),
  canonical_slug: z.string().optional(),
  name: z.string().optional(),
  description: z.string().nullable().optional(),
  task: z.string().optional(),
  author: z.string().optional(),
  context_length: z.unknown().optional(),
  input_modalities: z.array(CloudflareMarketplaceModalitySchema).optional(),
  output_modalities: z.array(CloudflareMarketplaceModalitySchema).optional()
})

export const CloudflareWorkersModelsResponseSchema = z.looseObject({
  data: z.array(CloudflareWorkersModelSchema).optional(),
  result: z.array(CloudflareWorkersModelSchema).optional(),
  result_info: z
    .looseObject({
      count: z.number().optional(),
      page: z.number().optional(),
      per_page: z.number().optional(),
      total_count: z.number().optional()
    })
    .optional()
})

// === AIHubMix ===

export const AIHubMixModelsResponseSchema = z.object({
  data: z.array(
    z.looseObject({
      model_id: z.string(),
      model_name: z.string().optional(),
      developer_id: z.number().optional(),
      desc: z.string().optional(),
      pricing: z
        .looseObject({
          cache_read: z.number().optional(),
          cache_write: z.number().optional(),
          input: z.number().optional(),
          output: z.number().optional()
        })
        .optional(),
      types: z.string().optional(),
      features: z.string().optional(),
      input_modalities: z.string().optional(),
      endpoints: z.string().optional(),
      max_output: z.number().optional(),
      context_length: z.number().optional()
    })
  ),
  message: z.string().optional(),
  success: z.boolean().optional()
})
