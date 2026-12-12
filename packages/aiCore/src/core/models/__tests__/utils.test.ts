import type { LanguageModelV2, LanguageModelV4 } from '@ai-sdk/provider'
import { describe, expect, it } from 'vitest'

import type { AiSdkModel } from '../../providers'
import { hasModelId, isV2Model, isV4Model } from '../utils'

describe('Model Type Guards', () => {
  describe('isV2Model', () => {
    it('should return true for V2 models', () => {
      const v2Model: AiSdkModel = {
        specificationVersion: 'v2',
        modelId: 'test-model',
        provider: 'test-provider'
      } as LanguageModelV2

      expect(isV2Model(v2Model)).toBe(true)
    })

    it('should return false for V4 models', () => {
      const v4Model: AiSdkModel = {
        specificationVersion: 'v4',
        modelId: 'test-model',
        provider: 'test-provider'
      } as LanguageModelV4

      expect(isV2Model(v4Model)).toBe(false)
    })

    it('should return false for non-object values', () => {
      expect(isV2Model('model-id' as any)).toBe(false)
      expect(isV2Model(null as any)).toBe(false)
      expect(isV2Model(undefined as any)).toBe(false)
      expect(isV2Model(123 as any)).toBe(false)
    })

    it('should return false for objects without specificationVersion', () => {
      const invalidModel = {
        modelId: 'test-model',
        provider: 'test-provider'
      } as any

      expect(isV2Model(invalidModel)).toBe(false)
    })
  })

  describe('isV4Model', () => {
    it('should return true for V4 models', () => {
      const v4Model: AiSdkModel = {
        specificationVersion: 'v4',
        modelId: 'test-model',
        provider: 'test-provider'
      } as LanguageModelV4

      expect(isV4Model(v4Model)).toBe(true)
    })

    it('should return false for V2 models', () => {
      const v2Model: AiSdkModel = {
        specificationVersion: 'v2',
        modelId: 'test-model',
        provider: 'test-provider'
      } as LanguageModelV2

      expect(isV4Model(v2Model)).toBe(false)
    })

    it('should return false for non-object values', () => {
      expect(isV4Model('model-id' as any)).toBe(false)
      expect(isV4Model(null as any)).toBe(false)
      expect(isV4Model(undefined as any)).toBe(false)
    })

    it('should return false for objects without specificationVersion', () => {
      const invalidModel = {
        modelId: 'test-model',
        provider: 'test-provider'
      } as any

      expect(isV4Model(invalidModel)).toBe(false)
    })
  })

  describe('Type Guard Correctness', () => {
    it('should correctly distinguish between V2 and V4 models', () => {
      const v2Model: AiSdkModel = {
        specificationVersion: 'v2',
        modelId: 'v2-model'
      } as LanguageModelV2

      const v4Model: AiSdkModel = {
        specificationVersion: 'v4',
        modelId: 'v4-model'
      } as LanguageModelV4

      // V2 model should only match isV2Model
      expect(isV2Model(v2Model)).toBe(true)
      expect(isV4Model(v2Model)).toBe(false)

      // V4 model should only match isV4Model
      expect(isV2Model(v4Model)).toBe(false)
      expect(isV4Model(v4Model)).toBe(true)
    })

    it('should narrow type correctly for V2 models', () => {
      const model: AiSdkModel = {
        specificationVersion: 'v2',
        modelId: 'test'
      } as LanguageModelV2

      if (isV2Model(model)) {
        expect(model.specificationVersion).toBe('v2')
      }
    })

    it('should narrow type correctly for V4 models', () => {
      const model: AiSdkModel = {
        specificationVersion: 'v4',
        modelId: 'test'
      } as LanguageModelV4

      if (isV4Model(model)) {
        expect(model.specificationVersion).toBe('v4')
      }
    })
  })

  describe('hasModelId', () => {
    it('should return true for objects with modelId string property', () => {
      const modelWithId = {
        modelId: 'test-model-id',
        other: 'property'
      }

      expect(hasModelId(modelWithId)).toBe(true)
    })

    it('should return false for objects without modelId property', () => {
      const modelWithoutId = {
        other: 'property'
      }

      expect(hasModelId(modelWithoutId)).toBe(false)
    })

    it('should return false for objects with non-string modelId', () => {
      const modelWithNumericId = {
        modelId: 123
      }

      expect(hasModelId(modelWithNumericId)).toBe(false)
    })

    it('should return false for non-object values', () => {
      expect(hasModelId(null)).toBe(false)
      expect(hasModelId(undefined)).toBe(false)
      expect(hasModelId('string')).toBe(false)
      expect(hasModelId(123)).toBe(false)
      expect(hasModelId(true)).toBe(false)
    })

    it('should narrow type correctly', () => {
      const unknownValue: unknown = { modelId: 'test-id' }

      if (hasModelId(unknownValue)) {
        // TypeScript should allow accessing modelId as string
        expect(typeof unknownValue.modelId).toBe('string')
        expect(unknownValue.modelId).toBe('test-id')
      }
    })
  })
})
