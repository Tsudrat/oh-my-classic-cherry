import { MCP_AUTO_INSTALL_ARGS } from '@renderer/types'
import { describe, expect, it } from 'vitest'

import migrate from '../migrate'

const LEGACY_MCP_AUTO_INSTALL_PACKAGE = '@cherry/mcp-auto-install'
const CURRENT_MCP_AUTO_INSTALL_PACKAGE = '@mcpmarket/mcp-auto-install'

describe('store migrations', () => {
  describe('migration 207: StepFun Anthropic-compatible host backfill', () => {
    it('backfills anthropicApiHost for existing StepFun providers', async () => {
      const state = {
        llm: {
          providers: [
            {
              id: 'stepfun',
              apiHost: 'https://api.stepfun.com'
            }
          ]
        },
        _persist: { version: 206, rehydrated: false }
      }

      const migrated: any = await migrate(state, 207)

      expect(migrated.llm.providers[0].anthropicApiHost).toBe('https://api.stepfun.com')
    })

    it('preserves existing StepFun anthropicApiHost customizations', async () => {
      const state = {
        llm: {
          providers: [
            {
              id: 'stepfun',
              apiHost: 'https://api.stepfun.com',
              anthropicApiHost: 'https://custom.example.com'
            }
          ]
        },
        _persist: { version: 206, rehydrated: false }
      }

      const migrated: any = await migrate(state, 207)

      expect(migrated.llm.providers[0].anthropicApiHost).toBe('https://custom.example.com')
    })
  })

  describe('migration 215: Cloudflare provider registration', () => {
    it('adds the Cloudflare system provider once', async () => {
      const state = {
        llm: {
          providers: []
        },
        _persist: { version: 214, rehydrated: false }
      }

      const migrated: any = await migrate(state, 215)
      const cloudflareProviders = migrated.llm.providers.filter((provider: any) => provider.id === 'cloudflare')

      expect(cloudflareProviders).toHaveLength(1)
      expect(cloudflareProviders[0]).toMatchObject({
        id: 'cloudflare',
        name: 'Cloudflare',
        type: 'openai',
        isSystem: true
      })
    })
  })

  describe('migration 216: decision playground sidebar registration', () => {
    it('inserts decisions after translate without duplicating it', async () => {
      const state = {
        settings: {
          sidebarIcons: {
            visible: ['assistants', 'translate', 'knowledge'],
            disabled: []
          }
        },
        _persist: { version: 215, rehydrated: false }
      }

      const migrated: any = await migrate(state, 216)

      expect(migrated.settings.sidebarIcons.visible).toEqual(['assistants', 'translate', 'decisions', 'knowledge'])

      const migratedAgain: any = await migrate(migrated, 216)
      expect(migratedAgain.settings.sidebarIcons.visible).toEqual(['assistants', 'translate', 'decisions', 'knowledge'])
    })
  })

  describe('migration 217: DeepSeek Responses provider migration', () => {
    it('updates the official provider type and canonicalizes retired flash models', async () => {
      const state = {
        llm: {
          providers: [
            {
              id: 'deepseek',
              type: 'openai',
              isNotSupportArrayContent: true,
              apiOptions: { isNotSupportArrayContent: true },
              models: [
                {
                  id: 'deepseek-flash',
                  provider: 'deepseek',
                  name: 'deepseek-flash',
                  group: 'DeepSeek',
                  capabilities: [{ type: 'text' }]
                },
                { id: 'deepseek-v4-flash', provider: 'deepseek', name: 'deepseek-v4-flash', group: 'DeepSeek' },
                { id: 'deepseek-v4-pro', provider: 'deepseek', name: 'deepseek-v4-pro', group: 'DeepSeek' }
              ]
            },
            { id: 'custom-deepseek', type: 'openai' }
          ],
          defaultModel: { id: 'deepseek-v4-flash-vision-exp', provider: 'deepseek', name: 'legacy', group: 'DeepSeek' },
          topicNamingModel: { id: 'deepseek-v4.1-flash', provider: 'deepseek', name: 'legacy', group: 'DeepSeek' },
          translateModel: {
            id: 'deepseek-reasoner',
            provider: 'deepseek',
            name: 'deepseek-reasoner',
            group: 'DeepSeek'
          }
        },
        memory: {
          memoryConfig: {
            llmModel: { id: 'deepseek-v4-flash', provider: 'deepseek', name: 'legacy', group: 'DeepSeek' }
          }
        },
        assistants: {
          defaultAssistant: {
            id: 'default',
            model: { id: 'deepseek-chat', provider: 'deepseek', name: 'deepseek-chat', group: 'DeepSeek' }
          },
          assistants: [
            {
              id: 'assistant-1',
              model: { id: 'deepseek-v4.1-flash', provider: 'deepseek', name: 'legacy', group: 'DeepSeek' }
            }
          ],
          presets: [
            {
              id: 'preset-1',
              defaultModel: { id: 'deepseek-reasoner', provider: 'deepseek', name: 'legacy', group: 'DeepSeek' }
            }
          ]
        },
        _persist: { version: 216, rehydrated: false }
      }

      const migrated: any = await migrate(state, 217)

      expect(migrated.llm.providers[0].type).toBe('openai-response')
      expect(migrated.llm.providers[0].isNotSupportArrayContent).toBeUndefined()
      expect(migrated.llm.providers[0].apiOptions.isNotSupportArrayContent).toBeUndefined()
      expect(migrated.llm.providers[0].models.map((model: any) => model.id)).toEqual([
        'deepseek-flash',
        'deepseek-v4-pro'
      ])
      expect(migrated.llm.providers[0].models[0].capabilities).toEqual([{ type: 'text' }])
      expect(migrated.llm.providers[1].type).toBe('openai')
      expect(migrated.llm.defaultModel.id).toBe('deepseek-flash')
      expect(migrated.llm.defaultModel.name).toBe('legacy')
      expect(migrated.llm.topicNamingModel.id).toBe('deepseek-flash')
      expect(migrated.llm.translateModel.id).toBe('deepseek-v4-pro')
      expect(migrated.memory.memoryConfig.llmModel.id).toBe('deepseek-flash')
      expect(migrated.assistants.defaultAssistant.model.id).toBe('deepseek-flash')
      expect(migrated.assistants.assistants[0].model.id).toBe('deepseek-flash')
      expect(migrated.assistants.presets[0].defaultModel.id).toBe('deepseek-v4-pro')
    })
  })

  describe('migration 209: mcp-auto-install package repair', () => {
    it('replaces only the stale package name while preserving command and extra args', async () => {
      const state = {
        mcp: {
          servers: [
            {
              id: 'mcp-auto-install',
              name: LEGACY_MCP_AUTO_INSTALL_PACKAGE,
              command: 'bun',
              args: ['x', LEGACY_MCP_AUTO_INSTALL_PACKAGE, 'connect', '--json'],
              isActive: false
            }
          ]
        },
        _persist: { version: 208, rehydrated: false }
      }

      const migrated: any = await migrate(state, 209)

      expect(migrated.mcp.servers[0].command).toBe('bun')
      expect(migrated.mcp.servers[0].args).toEqual(['x', CURRENT_MCP_AUTO_INSTALL_PACKAGE, 'connect', '--json'])
    })

    it('preserves custom command and additional user flags', async () => {
      const state = {
        mcp: {
          servers: [
            {
              id: 'mcp-auto-install',
              name: LEGACY_MCP_AUTO_INSTALL_PACKAGE,
              command: '/usr/local/bin/npx',
              args: [
                '--registry',
                'https://custom.registry.com',
                LEGACY_MCP_AUTO_INSTALL_PACKAGE,
                'connect',
                '--json',
                '--verbose'
              ],
              isActive: false
            }
          ]
        },
        _persist: { version: 208, rehydrated: false }
      }

      const migrated: any = await migrate(state, 209)

      expect(migrated.mcp.servers[0].command).toBe('/usr/local/bin/npx')
      expect(migrated.mcp.servers[0].args).toEqual([
        '--registry',
        'https://custom.registry.com',
        CURRENT_MCP_AUTO_INSTALL_PACKAGE,
        'connect',
        '--json',
        '--verbose'
      ])
    })

    it('leaves correctly configured auto-install servers unchanged', async () => {
      const state = {
        mcp: {
          servers: [
            {
              id: 'mcp-auto-install',
              name: LEGACY_MCP_AUTO_INSTALL_PACKAGE,
              command: 'npx',
              args: [...MCP_AUTO_INSTALL_ARGS],
              isActive: false
            }
          ]
        },
        _persist: { version: 208, rehydrated: false }
      }

      const migrated: any = await migrate(state, 209)

      expect(migrated.mcp.servers[0].command).toBe('npx')
      expect(migrated.mcp.servers[0].args).toEqual(MCP_AUTO_INSTALL_ARGS)
    })
  })
})
