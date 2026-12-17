import { createHash } from 'node:crypto'
import { shopify } from '$lib/clients/shopify'
import { DIRECTUS_ADMIN_KEY } from '$env/static/private'
import { directus } from '$lib/clients/directus'
import { readItems } from '@directus/sdk'

const PRODUCTION_TYPES = ['Made to Order', 'Kit']
const NON_PRODUCTION = /gift box|gift wrap|gift card/i
const DEFAULT_PROCESSING_DAYS = 21

export type QuestCustomer = { name: string, key: string }

export type OpenQuestOrder = {
  name: string
  createdAt: string
  note: string | null
  customer: QuestCustomer | null
  lineItems: Array<{
    title: string
    quantity: number
    variantTitle: string | null
    realm: string | null
    realmId: string | null
    customAttributes: Array<{ key: string, value: string }>
  }>
}

export type QuestHistoryEntry = {
  order: string
  goblin: string
  date: string
  title: string
  quantity: number
  realm: string | null
  realmId: string | null
  kit: boolean
  customer: QuestCustomer | null
}

type ShopifyLineItem = {
  title: string
  quantity: number
  currentQuantity: number
  variantTitle: string | null
  customAttributes: Array<{ key: string, value: string }>
  product: {
    title: string
    productType: string
    realm: { value: string, reference: { displayName: string } | null } | null
  } | null
}

type ShopifyCustomer = { id: string, firstName: string | null, lastName: string | null } | null

const LINE_ITEM_FIELDS = `
  lineItems(first: 50) {
    edges {
      node {
        title
        quantity
        currentQuantity
        variantTitle
        customAttributes {
          key
          value
        }
        product {
          title
          productType
          realm: metafield(namespace: "custom", key: "realm") {
            value
            reference {
              ... on Metaobject {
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

// The realm name needs the read_metaobjects scope; without it only the metaobject id comes back.
const realmOf = (item: ShopifyLineItem) => ({
  realm: item.product?.realm?.reference?.displayName ?? null,
  realmId: item.product?.realm?.value ?? null
})

const isProduction = (item: ShopifyLineItem) => {
  if (!item.product || item.currentQuantity === 0) return false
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

const productionItems = (lineItems: { edges: Array<{ node: ShopifyLineItem }> }) =>
  lineItems.edges.map((edge) => edge.node).filter(isProduction)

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

export const getOpenQuests = async () => {
  const result = await shopify.query({
    data: `
      query {
        orders(first: 100, sortKey: CREATED_AT, query: "fulfillment_status:unfulfilled AND status:open") {
          edges {
            node {
              name
              createdAt
              note
              started: metafield(namespace: "custom", key: "started") {
                value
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

  return (result.data?.orders?.edges ?? [])
    .map((edge) => edge.node)
    .filter((order) => !order.started?.value)
    .map((order) => ({
      name: order.name,
      createdAt: order.createdAt,
      note: order.note || null,
      customer: customerOf(order.customer),
      lineItems: productionItems(order.lineItems).map((item) => ({
        title: item.title,
        quantity: item.currentQuantity,
        variantTitle: item.variantTitle,
        ...realmOf(item),
        customAttributes: item.customAttributes
      }))
    }))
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

  const results = await Promise.all(chunks.map((chunk) => shopify.query({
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
  })))

  return results
    .flatMap((result) => result.data?.orders?.edges ?? [])
    .map((edge) => edge.node)
    .filter((order) => goblinByOrder[order.name])
    .flatMap((order) => {
      const customer = customerOf(order.customer)
      const date = order.fulfillments?.[0]?.createdAt ?? order.createdAt
      return productionItems(order.lineItems).map((item) => ({
        order: order.name,
        goblin: goblinByOrder[order.name],
        date,
        title: item.title,
        quantity: item.quantity,
        ...realmOf(item),
        kit: /\bKit$|Cutout/i.test(item.title),
        customer
      }))
    })
    .sort((a, b) => b.date.localeCompare(a.date)) as QuestHistoryEntry[]
}
