<script lang="ts">
  import { type Material, type Project } from '$lib/clients/schema'
  import { money, relativeDate, roundToDecimals } from '$lib/formatters'
  import type { LineItem } from '$lib/services/orders'
  import { invalidateAll } from '$app/navigation'
  import { getLocale } from '$lib/paraglide/runtime';
  import { goblinsTablePan } from '$lib/actions/goblinsTablePan';

  let { data } = $props()

  const skillsKeys = [
    "Snaps",
    "Staples",
    "Cutting_Soft_Leather",
    "Dryad_Bark_Carving",
    "Belt_Roller",
    "Cutting_Veg_Tan",
    "Saddle_Stitch",
    "X_Stitch",
    "Machine_Sewing",
    "Complex_Assembly",
    "Hand_Stamping",
    "Press_Stamping",
    "Tooling_Lines",
    "Stain_Shading",
    "Tooling_Lines_with_Bevels",
    "Sheridanstyle_Tooling",
  ]

  let { projects, totals, assignedHours, assignedskills } = $derived.by(() => {

    let totals = {
      hours: 0,
      assignedHours: 0,
      readyHours: 0,
      totalReady: 0,
    }

    let assignedHours = data.goblins.reduce((acc, goblin) => {
      acc[goblin.id] = 0
      return acc
    }, {} as Record<string, number>)

    let assignedskills = data.goblins.reduce((acc, goblin) => {
      acc[goblin.id] = {}
      return acc
    }, {} as Record<string, { [skill: string]: boolean }>)

    // Iterate through all orders and their line items
    return {
      projects: data.orders.flatMap(order => {
        totals.totalReady += data.assignments[order.name]?.ready ? 1 : 0;
        return order.lineItems.flatMap((lineItem, index) => {
          // Find the variant for this line item
          const variant = data.variants[lineItem.variant?.product.id]
          if (variant && variant.projects) {
            const both = lineItem.variant.title.includes('Both') || lineItem.variant.title.includes('Pair')
            // Add all project IDs from this variant
            return variant.projects.map(projectId => {
              const hours = data.projects[projectId]?.hours ? data.projects[projectId]?.hours * lineItem.quantity * (both ? 2 : 1) : 0
              totals.hours += hours;
              if (data.assignments[order.name]?.goblin?.key) {
                assignedHours[data.assignments[order.name]?.goblin?.key] += hours;
                totals.assignedHours += hours;
                totals.readyHours += data.assignments[order.name]?.ready ? hours : 0;
                if (data.projects[projectId]?.skills) {
                  data.projects[projectId]?.skills.forEach(skill => {
                    assignedskills[data.assignments[order.name]?.goblin?.key][skill] = true
                  })
                }
              }
              
              return {
                orderId: order.id,
                order: order.name,
                tags: order.tags,
                customer: order.customer,
                created: order.createdAt,
                ready: data.assignments[order.name]?.ready,
                lineItem: lineItem.title + (lineItem.variant?.title ? ' – ' + lineItem.variant?.title : ''),
                customAttributes: lineItem.customAttributes,
                quantity: lineItem.quantity,
                goblin: data.assignments[order.name]?.goblin?.key,
                project: data.projects[projectId]?.name,
                hours,
                skills: data.projects[projectId]?.skills,
                first: index === 0
              }
            })
          }
          return {
            orderId: order.id,
            order: order.name,
            tags: order.tags,
            customer: order.customer,
            created: order.createdAt,
            ready: data.assignments[order.name]?.ready,
            lineItem: lineItem.title + (lineItem.variant?.title ? ' – ' + lineItem.variant?.title : ''),  
            customAttributes: lineItem.customAttributes,
            quantity: lineItem.quantity,
            goblin: data.assignments[order.name]?.goblin?.key,
            project: null as string,
            hours: null as number,
            skills: null as Array<string>,
            first: index === 0
          }
        })
      }),
      totals,
      assignedHours,
      assignedskills
    }
  })

  async function updateOrder(name: string, goblin: string) {
    await fetch(`/api/orders`, {
      method: 'PUT',
      body: JSON.stringify({ name, goblin })
    })
    await invalidateAll()
  }

  async function updateOrderReady(name: string, ready: boolean) {
    await fetch(`/api/orders`, {
      method: 'PUT',
      body: JSON.stringify({ name, ready })
    })
    await invalidateAll()
  }
</script>

<section>
<table>
  <thead>
    <tr>
      <th class="td--small">{getLocale() === 'fr' ? 'Commande' : 'Order'}</th>
      <!-- <th>Customer</th> -->
      <th class="td--small">{getLocale() === 'fr' ? 'Créée' : 'Created'}</th>
      <th>Tags</th>
      <!-- <th>Goblin</th> -->
      <th class="td--small">{getLocale() === 'fr' ? 'Prête': 'Ready'}</th>
      <th>Item</th>
      <th class="td--small">{getLocale() === 'fr' ? 'Quantité' : 'Quantity'}</th>
      <th>{getLocale() === 'fr' ? 'Projet' : 'Project'}</th>
      <th>{getLocale() === 'fr' ? 'Heures' : 'Hours'}</th>
      <th>Skills</th>
    </tr>
  </thead>
  <tbody>
    {#each projects as project}
      <tr>
        <td class="td--small">{#if project.first}<a href="https://admin.shopify.com/store/foxes-and-ravens/orders/{project.orderId.split('/Order/')[1]}" target="_blank">{project.order}<br>{project.customer?.firstName} {project.customer?.lastName}</a>{/if}</td>
        <td class="td--small">{#if project.first}{relativeDate(project.created)}{/if}</td>
        <td>{#if project.first}{project.tags ? project.tags.join(', ') : ''}{/if}</td>
        <!-- <td>
          {#if project.first}
          <select oninput={(e) => updateOrder(project.order, e.currentTarget.value)}>
            <option value=""></option>
            {#each data.goblins as goblin}
              <option value={goblin.id} selected={project.goblin === goblin.id}>{goblin.name}</option>
            {/each}
          </select>
          {/if}
        </td> -->
        <td class="td--small td--checkbox">
          {#if project.first}
          <input type="checkbox" checked={project.ready} oninput={(e) => updateOrderReady(project.order, e.currentTarget.checked)}>
          {/if}
        </td>
        <td>{project.lineItem}{#if project.customAttributes.length > 0}<br><small>{project.customAttributes.map(attribute => `${attribute.key}: ${attribute.value}`).join('\n ')}</small>{/if}</td>
        <td class="td--small">{project.quantity}</td>
        <td>{project.project}</td>
        <td>{project.hours ? project.hours : ''}</td>
        <td>{project.skills ? project.skills.join(', ') : ''}</td>
      </tr>
    {/each}
  </tbody>
  <tfoot>
    <tr>
      <td class="td--small">Total</td>
      <td class="td--small"></td>
      <td></td>
      <!-- <td></td> -->
      <td class="td--small td--progress" style:--progress={totals.totalReady / data.orders.length}><span>{totals.totalReady} / {data.orders.length}</span></td>
      <td></td>
      <td class="td--small"></td>
      <td></td>
      <td class="td--progress" style:--progress={totals.readyHours / totals.hours}><span>{roundToDecimals(totals.readyHours, 2)} / {roundToDecimals(totals.hours, 2)}</span></td>
      <td></td>
    </tr>
  </tfoot>
</table>

<table class="goblins" use:goblinsTablePan>
  <thead>
    <tr>
      <th>Goblin</th>
      <th>{getLocale() === 'fr' ? 'Heures' : 'Hours'}</th>
      <th>Skills</th>
    </tr>
  </thead>
  <tbody>
    {#each data.goblins.filter(goblin => goblin.id === data.id) as goblin}
      <tr>
        <td>{goblin.name}</td>
        <td class:alert={assignedHours[goblin.id] > goblin.available_hours}>{roundToDecimals(assignedHours[goblin.id], 2)} / {roundToDecimals(goblin.available_hours, 2)}</td>
        <td class="skills">
          {#each skillsKeys.map(skill => goblin[skill]) as skill, index}
          <!-- {skillsKeys[index].replaceAll('_', ' ')} -->
          
          <div title={skillsKeys[index].replace('style', '-style').replaceAll('_', ' ')} class="skill--{skill}" class:active={assignedskills[goblin.id][skillsKeys[index].replace('style', '-style').replaceAll('_', ' ')]} style:--top={`${100 * (skill / 3)}%`}></div>
          {/each}
        </td>
      </tr>
    {/each}
  </tbody>
</table>
</section>

<style lang="scss">
  section {
    display: flex;
    flex-direction: row;
  }

  table {
    // table-layout: fixed;
    // border-collapse: collapse;

    &.goblins {
      position: sticky;
      right: 0;
      top: 0;
      z-index: 2;
      background-color: $blanc;
      height: fit-content;
      box-shadow: -10px 10px 20px $grey;

      td.alert {
        background-color: rgba($rouge, 0.333);
      }

      td.skills {
        display: flex;
        flex-direction: row;
        align-items: flex-end;
        height: 100%;
        padding: 0;

        div {
          position: relative;
          flex: 1;
          height: 100%;
          
          &:after {
            content: '';
            border-top: 1px solid $noir;
            position: absolute;
            bottom: var(--top);
            left: 0;
            width: 100%;
          }

          &.active {
            background-color: rgba($bleu, 0.5);

            &.skill--0 {
              background-color: rgba($rouge, 0.5);
            }

            &.skill--1 {
              background-color: rgba($jaune, 0.5);
            }

            &.skill--3 {
              background-color: rgba($vert, 0.5);
            }
          }
        }
      }
    }

    td, th {
      border: 1px solid $grey;
      min-width: 200px;
      // box-shadow: 0px 0px 20px $grey inset;
    }

    th {
      vertical-align: bottom;
    }

    td,
    th {
      &.td--small {
        min-width: 100px;
      }

      &.td--checkbox {
        padding: $s0;
      }
    }

    td.td--progress {
      position: relative;

      span {
        position: relative;
        z-index: 1;
      }

      &:before {
        content: '';
        position: absolute;
        top: 0;
        left: 0;
        z-index: 0;
        display: block;
        width: calc(var(--progress) * 100%);
        height: 100%;
        background: linear-gradient(to right, rgba($rouge, 0.5), rgba($jaune, 0.5), rgba($bleu, 0.5), rgba($vert, 0.5));
        background-size: 200px 100%;
      }

      &.td--small {
        &:before {
          background-size: 100px 100%;
        }
      }
    }

    tbody {
      tr {
        &:hover {
          background-color: rgba($gris-pale, 0.5);
        }
      }
    }
    
    thead,
    tfoot {
      position: sticky;
      top: 0;
      z-index: 2;

      td, th {
        background-color: $blanc;
        // border: 1px solid $grey;
      }
    }

    tfoot {
      top: auto;
      bottom: 0;
    }
  }
</style>
