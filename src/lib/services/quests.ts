import { createHash } from 'node:crypto'
import { shopify } from '$lib/clients/shopify'
import { DIRECTUS_ADMIN_KEY } from '$env/static/private'
import { directus } from '$lib/clients/directus'
import { readItems } from '@directus/sdk'

const PRODUCTION_TYPES = ['Made to Order', 'Kit']
const NON_PRODUCTION = /gift box|gift wrap|gift card/i
const PRICE_ADDER = /\s*\(\+\s*([^\d\s]*)\s*([\d.,]+)\)\s*$/
const DEFAULT_PROCESSING_DAYS = 21
const CANCELLED_LOOKBACK_DAYS = 30
const ORDERS_PAGE_SIZE = 25
const DAY_MS = 24 * 60 * 60 * 1000

export type QuestCustomer = { name: string, key: string }

export type QuestOption = {
  key: string
  value: string
  price: { amount: number, currency: string } | null
  raw: { key: string, value: string }
}

type QuestProduct = {
  id: string
  productId: string
  handle: string
  variantId: string | null
  sku: string | null
  title: string
  realm: string | null
  realmHandle: string | null
  realmId: string | null
}

export type OpenQuestLineItem = QuestProduct & {
  variantTitle: string | null
  quantity: number
  unfulfilledQuantity: number
  fulfillmentStatus: 'unfulfilled' | 'partial' | 'fulfilled'
  onHold: boolean
  options: QuestOption[]
}

export type OpenQuestOrder = {
  name: string
  createdAt: string
  dueAt: string
  note: string | null
  tags: string[]
  cancelled: boolean
  cancelledAt: string | null
  fulfillmentStatus: string
  onHold: boolean
  startedAt: string | null
  readyAt: string | null
  customer: QuestCustomer | null
  lineItems: OpenQuestLineItem[]
}

export type QuestHistoryEntry = QuestProduct & {
  order: string
  goblin: string
  date: string
  quantity: number
  kit: boolean
  customer: QuestCustomer | null
}

type ShopifyLineItem = {
  id: string
  title: string
  sku: string | null
  quantity: number
  currentQuantity: number
  unfulfilledQuantity: number
  variantTitle: string | null
  customAttributes: Array<{ key: string, value: string }>
  variant: { id: string, sku: string | null } | null
  product: {
    id: string
    handle: string
    title: string
    productType: string
    realm: { value: string, reference: { handle: string, displayName: string } | null } | null
  } | null
}

type ShopifyCustomer = { id: string, firstName: string | null, lastName: string | null } | null

const LINE_ITEM_FIELDS = `
  lineItems(first: 50) {
    edges {
      node {
        id
        title
        sku
        quantity
        currentQuantity
        unfulfilledQuantity
        variantTitle
        customAttributes {
          key
          value
        }
        variant {
          id
          sku
        }
        product {
          id
          handle
          title
          productType
          realm: metafield(namespace: "custom", key: "realm") {
            value
            reference {
              ... on Metaobject {
                handle
                displayName
              }
            }
          }
        }
      }
    }
  }
`

const escapeGraphqlString = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const productOf = (item: ShopifyLineItem): QuestProduct => ({
  id: item.id,
  productId: item.product!.id,
  handle: item.product!.handle,
  variantId: item.variant?.id ?? null,
  sku: item.sku || item.variant?.sku || null,
  title: item.title,
  realm: item.product?.realm?.reference?.displayName ?? null,
  realmHandle: item.product?.realm?.reference?.handle ?? null,
  realmId: item.product?.realm?.value ?? null
})

const parseAmount = (amount: string) =>
  parseFloat(/,\d{1,2}$/.test(amount) ? amount.replace(/\./g, '').replace(',', '.') : amount.replace(/,/g, ''))

const optionOf = ({ key, value }: { key: string, value: string }): QuestOption => {
  const match = value.match(PRICE_ADDER)
  return {
    key: key.replace(/^_+/, '').trim(),
    value: (match ? value.slice(0, match.index) : value).trim(),
    price: match ? { amount: parseAmount(match[2]), currency: match[1] } : null,
    raw: { key, value }
  }
}

const fulfillmentStatusOf = (item: ShopifyLineItem) =>
  item.unfulfilledQuantity === 0 ? 'fulfilled' : item.unfulfilledQuantity < item.currentQuantity ? 'partial' : 'unfulfilled'

// Cancelled orders keep their removed lines so the app can see which pieces were dropped.
const isProduction = (item: ShopifyLineItem, keepRemoved = false) => {
  if (!item.product || (!keepRemoved && item.currentQuantity === 0)) return false
  if (!PRODUCTION_TYPES.includes(item.product.productType)) return false
  return !NON_PRODUCTION.test(item.title) && !NON_PRODUCTION.test(item.product.title)
}

const customerOf = (customer: ShopifyCustomer): QuestCustomer | null => {
  if (!customer) return null
  const initial = customer.lastName?.trim()[0]
  return {
    name: [customer.firstName?.trim(), initial ? `${initial.toUpperCase()}.` : null].filter(Boolean).join(' '),
    key: createHash('sha1').update(customer.id).digest('hex').slice(0, 7)
  }
}

const productionItems = (lineItems: { edges: Array<{ node: ShopifyLineItem }> }, keepRemoved = false) =>
  lineItems.edges.map((edge) => edge.node).filter((item) => isProduction(item, keepRemoved))

export const getProcessingTime = async () => {
  const result = await shopify.query({
    data: `
      query {
        shop {
          metafield(namespace: "production_time", key: "processing_time") {
            value
          }
        }
      }
    `
  })

  const text = (result.data?.shop?.metafield?.value as string | undefined) ?? ''
  const match = text.match(/(\d+(?:\.\d+)?)\s*(week|day)/i)
  const days = match ? Math.round(parseFloat(match[1]) * (/week/i.test(match[2]) ? 7 : 1)) : DEFAULT_PROCESSING_DAYS

  return { text, days }
}

const getHeldLineItemIds = async (fulfillmentOrderIds: string[]) => {
  if (fulfillmentOrderIds.length === 0) return new Set<string>()

  const result = await shopify.query({
    data: `
      query {
        nodes(ids: [${fulfillmentOrderIds.map((id) => `"${id}"`).join(',')}]) {
          ... on FulfillmentOrder {
            lineItems(first: 50) {
              edges {
                node {
                  lineItem {
                    id
                  }
                }
              }
            }
          }
        }
      }
    `
  })

  return new Set<string>(
    (result.data?.nodes ?? []).flatMap((node) => node?.lineItems?.edges.map((edge) => edge.node.lineItem.id) ?? [])
  )
}

export const getOpenQuests = async (processingDays: number) => {
  const cancelledSince = new Date(Date.now() - CANCELLED_LOOKBACK_DAYS * DAY_MS).toISOString().slice(0, 10)
  const search = `-fulfillment_status:fulfilled AND (status:open OR (status:cancelled AND updated_at:>=${cancelledSince}))`

  const orders = []
  let cursor: string | null = null
  do {
    const result = await shopify.query({
      data: `
        query {
          orders(first: ${ORDERS_PAGE_SIZE}, sortKey: CREATED_AT${cursor ? `, after: "${cursor}"` : ''}, query: "${search}") {
            pageInfo {
              hasNextPage
              endCursor
            }
            edges {
              node {
                name
                createdAt
                note
                tags
                cancelledAt
                displayFulfillmentStatus
                started: metafield(namespace: "custom", key: "started") {
                  value
                }
                ready: metafield(namespace: "custom", key: "ready") {
                  value
                }
                customer {
                  id
                  firstName
                  lastName
                }
                fulfillmentOrders(first: 5) {
                  edges {
                    node {
                      id
                      status
                    }
                  }
                }
                ${LINE_ITEM_FIELDS}
              }
            }
          }
        }
      `
    })

    if (result.errors) throw new Error(`Failed to load open orders: ${JSON.stringify(result.errors)}`)

    orders.push(...result.data.orders.edges.map((edge) => edge.node))
    cursor = result.data.orders.pageInfo.hasNextPage ? result.data.orders.pageInfo.endCursor : null
  } while (cursor)

  const heldFulfillmentOrderIds = orders.flatMap((order) =>
    order.fulfillmentOrders.edges.filter((edge) => edge.node.status === 'ON_HOLD').map((edge) => edge.node.id as string)
  )
  const heldLineItemIds = await getHeldLineItemIds(heldFulfillmentOrderIds)

  return orders
    .map((order) => {
      const cancelled = Boolean(order.cancelledAt)
      return {
        name: order.name,
        createdAt: order.createdAt,
        dueAt: new Date(Date.parse(order.createdAt) + processingDays * DAY_MS).toISOString(),
        note: order.note || null,
        tags: order.tags,
        cancelled,
        cancelledAt: order.cancelledAt,
        fulfillmentStatus: order.displayFulfillmentStatus,
        onHold: order.fulfillmentOrders.edges.some((edge) => edge.node.status === 'ON_HOLD'),
        startedAt: order.started?.value ?? null,
        readyAt: order.ready?.value ?? null,
        customer: customerOf(order.customer),
        lineItems: productionItems(order.lineItems, cancelled).map((item) => ({
          ...productOf(item),
          variantTitle: item.variantTitle,
          quantity: cancelled ? item.quantity : item.currentQuantity,
          unfulfilledQuantity: item.unfulfilledQuantity,
          fulfillmentStatus: fulfillmentStatusOf(item),
          onHold: heldLineItemIds.has(item.id),
          options: item.customAttributes.map(optionOf)
        }))
      }
    })
    .filter((order) => order.lineItems.length > 0) as OpenQuestOrder[]
}

export const getQuestHistory = async () => {
  const doneOrders = await directus(DIRECTUS_ADMIN_KEY).request(readItems('orders', {
    limit: 300,
    sort: ['-date_updated'],
    filter: {
      goblin: { _nnull: true },
      ready: { _eq: true }
    }
  }))

  const goblinByOrder = Object.fromEntries(doneOrders.map((order) => [order.order, order.goblin.key]))
  const names = Object.keys(goblinByOrder)

  const chunks: string[][] = []
  for (let i = 0; i < names.length; i += 50) chunks.push(names.slice(i, i + 50))

  // Sequential so the chunks don't drain Shopify's query cost bucket at once and get throttled.
  const results = []
  for (const chunk of chunks) {
    const result = await shopify.query({
      data: `
        query {
          orders(first: 50, query: "${chunk.map((name) => `name:${escapeGraphqlString(name)}`).join(' OR ')}") {
            edges {
              node {
                name
                createdAt
                fulfillments(first: 1) {
                  createdAt
                }
                customer {
                  id
                  firstName
                  lastName
                }
                ${LINE_ITEM_FIELDS}
              }
            }
          }
        }
      `
    })
    if (result.errors) throw new Error(`Failed to load order history: ${JSON.stringify(result.errors)}`)
    results.push(result)
  }

  return results
    .flatMap((result) => result.data?.orders?.edges ?? [])
    .map((edge) => edge.node)
    .filter((order) => goblinByOrder[order.name])
    .flatMap((order) => {
      const customer = customerOf(order.customer)
      const date = order.fulfillments?.[0]?.createdAt ?? order.createdAt
      return productionItems(order.lineItems).map((item) => ({
        ...productOf(item),
        order: order.name,
        goblin: goblinByOrder[order.name],
        date,
        quantity: item.quantity,
        kit: /\bKit$|Cutout/i.test(item.title),
        customer
      }))
    })
    .sort((a, b) => b.date.localeCompare(a.date)) as QuestHistoryEntry[]
}
