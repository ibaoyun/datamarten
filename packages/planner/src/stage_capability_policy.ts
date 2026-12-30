import type { CapabilitySnapshot } from '@datamarten/catalog'
import type { BlueprintStage } from './blueprint.ts'

export interface StageCapabilityChoice {
  readonly typeKey: string
  readonly detail: string
}

const DATA_SHAPING_BASE = [
  'data.object_make',
  'data.object_merge',
  'data.first_not_null',
  'data.type_convert',
  'data.json_parse',
  'data.json_stringify',
] as const

/**
 * Maps blueprint stage semantics to a focused set of candidate capabilities.
 *
 * This replaces blanket category expansion: each stage contributes only the
 * capabilities implied by its kind, bindings and explicit title requirements.
 * There is intentionally no total candidate budget; complex flows may select
 * as many legitimate capabilities as their stages require.
 */
export class StageCapabilityPolicy {
  select(
    stage: BlueprintStage,
    snapshot: CapabilitySnapshot,
  ): readonly StageCapabilityChoice[] {
    const choices = new Map<string, string>()
    const add = (typeKey: string, detail = `${stage.id}:${stage.kind}`): void => {
      if (snapshot.definition(typeKey) === undefined) return
      if (!choices.has(typeKey)) choices.set(typeKey, detail)
    }
    const title = stage.title
    const groups = new Set(stage.capabilityGroups)

    switch (stage.kind) {
      case 'browser_open':
        add('browser.playwright.open')
        break
      case 'browser_request':
        add('browser.playwright.request')
        add('browser.playwright.open', `${stage.id}:precondition`)
        break
      case 'browser_collect':
        add('browser.playwright.get_element_html')
        add('browser.playwright.get_page_info')
        add('html.clean', `${stage.id}:html-clean-helper`)
        if (/快照|snapshot/iu.test(title)) add('browser.playwright.snapshot')
        if (/截图|screenshot/iu.test(title)) add('browser.playwright.screenshot')
        if (/\bpdf\b/iu.test(title)) add('browser.playwright.pdf')
        break
      case 'navigation':
        add('browser.playwright.open')
        add('browser.playwright.goto')
        add('browser.playwright.click')
        add('browser.playwright.wait')
        if (/填写|输入|fill/iu.test(title)) add('browser.playwright.fill')
        if (/选择|select/iu.test(title)) add('browser.playwright.select')
        break
      case 'api_call':
      case 'submit_external':
        add('api.method')
        break
      case 'http_request':
        add('http.request')
        break
      case 'mcp_call':
        add('mcp.call')
        break
      case 'llm_extract':
        add('llm.complete')
        break
      case 'table_read':
        add('data.table_read')
        add('data.table_query')
        break
      case 'table_write':
        add('data.table_write')
        break
      case 'table_clear':
        add('data.table_clear')
        break
      case 'table_cursor':
        add('data.table_cursor_reset')
        break
      case 'condition':
        add('flow.if')
        break
      case 'loop':
        add('flow.if')
        if (groups.has('flow/counter') || /计数|counter/iu.test(title)) {
          add('flow.counter')
          add('flow.counter_reset')
        }
        break
      case 'subflow':
        add('workflow.run')
        break
      case 'script':
        add('script.run')
        break
      case 'file_process':
        this.addCategory(snapshot, choices, 'io', stage.id)
        if (
          groups.has('office/excel') ||
          groups.has('office/pdf') ||
          /excel|pdf|markdown|表格|文档/iu.test(title)
        ) {
          this.addCategory(snapshot, choices, 'office', stage.id)
        }
        break
      case 'data_transform':
        this.selectDataTransform(stage, snapshot, choices)
        break
      case 'other':
        this.selectOther(stage, snapshot, choices)
        break
      default:
        break
    }
    return [...choices.entries()].map(([typeKey, detail]) => ({
      typeKey,
      detail,
    }))
  }

  private selectDataTransform(
    stage: BlueprintStage,
    snapshot: CapabilitySnapshot,
    choices: Map<string, string>,
  ): void {
    const title = stage.title
    const groups = new Set(stage.capabilityGroups)
    const add = (typeKey: string): void => {
      if (snapshot.definition(typeKey) !== undefined) {
        if (!choices.has(typeKey)) choices.set(typeKey, `${stage.id}:data_transform`)
      }
    }
    if (/html.*清洗|清洗.*html|clean.*html|html.*clean/iu.test(title)) {
      add('html.clean')
      return
    }
    for (const typeKey of DATA_SHAPING_BASE) add(typeKey)
    if (groups.has('data/structure') && /构造|解构|数组|object|array/iu.test(title)) {
      add('data.object_destruct')
      add('data.construct')
      add('data.array_info')
    }
    if (
      (groups.has('data/text') || /文本|替换|正则|清洗|html|text/iu.test(title)) &&
      /文本|替换|正则|清洗|html|text|string/iu.test(title)
    ) {
      add('string.replace')
      add('text.construct')
      add('text.regex')
      add('html.clean')
    }
    if (groups.has('data/math') || /金额|数值|运算|计算|number/iu.test(title)) {
      add('data.operation')
    }
    if (
      (groups.has('data/datetime') || /时间|日期|datetime/iu.test(title)) &&
      /时间|日期|datetime/iu.test(title)
    ) {
      add('datetime.format')
      add('datetime.boundary')
      add('datetime.operation')
    }
    if (groups.has('data/url') || /url|链接/iu.test(title)) {
      add('url.parse')
      add('url.encode')
    }
  }

  private selectOther(
    stage: BlueprintStage,
    snapshot: CapabilitySnapshot,
    choices: Map<string, string>,
  ): void {
    const title = stage.title
    const add = (typeKey: string): void => {
      if (snapshot.definition(typeKey) !== undefined) {
        if (!choices.has(typeKey)) choices.set(typeKey, `${stage.id}:other`)
      }
    }
    if (/关闭.*浏览器|close.*browser|playwright.*close/iu.test(title)) {
      add('browser.playwright.close')
    } else if (/快照|snapshot/iu.test(title)) {
      add('browser.playwright.snapshot')
    } else if (/截图|screenshot/iu.test(title)) {
      add('browser.playwright.screenshot')
    } else if (/\bpdf\b/iu.test(title)) {
      add('browser.playwright.pdf')
    } else if (/html|页面内容|元素内容/iu.test(title)) {
      add('browser.playwright.get_element_html')
    } else if (/翻页|下一页|分页/iu.test(title)) {
      add('browser.playwright.click')
      add('browser.playwright.wait')
    } else if (stage.capabilityGroups.length > 0) {
      for (const group of stage.capabilityGroups) {
        const [category, subcategory] = group.split('/', 2)
        if (category === undefined || subcategory === undefined) continue
        for (const summary of snapshot.search({
          text: stage.title,
          category,
          subcategory,
          limit: 10,
        })) {
          add(summary.typeKey)
        }
      }
    }
  }

  private addCategory(
    snapshot: CapabilitySnapshot,
    choices: Map<string, string>,
    category: string,
    stageId: string,
  ): void {
    for (const summary of snapshot.search({ category, limit: 200 })) {
      if (!choices.has(summary.typeKey)) {
        choices.set(summary.typeKey, `${stageId}:category:${category}`)
      }
    }
  }
}
