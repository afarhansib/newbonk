'use strict'

const fs = require('fs')
const path = require('path')

const PROFESSION_NAMES = {
  0: 'Unemployed',
  1: 'Farmer',
  2: 'Fisherman',
  3: 'Shepherd',
  4: 'Fletcher',
  5: 'Librarian',
  6: 'Cartographer',
  7: 'Cleric',
  8: 'Armorer',
  9: 'Weaponsmith',
  10: 'Toolsmith',
  11: 'Butcher',
  12: 'Leatherworker',
  13: 'Stone Mason',
  14: 'Nitwit'
}

function professionLabel (variant) {
  if (variant == null) return 'Unknown'
  return PROFESSION_NAMES[Number(variant)] || `Variant #${variant}`
}

function emptyResult (professions = [], selectedVariant = null) {
  return {
    selectedVariant,
    professions,
    totalRolls: 0,
    totalEnchOffers: 0,
    avgEnchPerRoll: 0,
    rollsPerHour: 0,
    durationMs: 0,
    firstT: null,
    lastT: null,
    villagers: [],
    books: [],
    gearTrades: [],
    families: [],
    slots: [],
    otherTrades: [],
    recentRolls: []
  }
}

function analyzeTradeSurvey (projectRoot, { variant = null } = {}) {
  const rollsPath = path.join(projectRoot, 'data', 'trade-survey', 'rolls.jsonl')
  const selectedVariant = variant != null && variant !== '' && Number.isFinite(Number(variant)) ? Number(variant) : null
  if (!fs.existsSync(rollsPath)) {
    return emptyResult([], selectedVariant)
  }

  const raw = fs.readFileSync(rollsPath, 'utf8')
  const lines = raw.split('\n').filter(Boolean)
  const allRecords = []
  const profCounts = new Map()
  for (const line of lines) {
    try {
      const rec = JSON.parse(line)
      allRecords.push(rec)
      const v = rec.variant != null ? Number(rec.variant) : -1
      profCounts.set(v, (profCounts.get(v) || 0) + 1)
    } catch { /* skip partial line if still writing */ }
  }

  const professions = [...profCounts.entries()]
    .filter(([v]) => v >= 0)
    .sort((a, b) => b[1] - a[1])
    .map(([v, rolls]) => ({ variant: v, name: professionLabel(v), rolls }))

  const records = selectedVariant != null
    ? allRecords.filter((r) => Number(r.variant) === selectedVariant)
    : allRecords

  const totalRolls = records.length
  if (!totalRolls) {
    return emptyResult(professions, selectedVariant)
  }

  const firstT = records[0].t || null
  const lastT = records[records.length - 1].t || null
  const durationMs = firstT && lastT ? Math.max(0, Date.parse(lastT) - Date.parse(firstT)) : 0
  const rollsPerHour = durationMs > 60000 ? Number((totalRolls / (durationMs / 3600000)).toFixed(1)) : 0

  const villagers = [...new Set(records.map((r) => String(r.villagerId || '')).filter(Boolean))]
  const bookMap = new Map()
  const gearMap = new Map()
  const familyMap = new Map()
  const slotMap = new Map()
  const otherMap = new Map()
  let totalEnchOffers = 0

  for (const rec of records) {
    const seenBookThisRoll = new Set()
    const seenFamilyThisRoll = new Set()

    for (const r of rec.recipes || []) {
      const slot = Number(r.slot ?? -1)
      let sEntry = slotMap.get(slot)
      if (!sEntry) {
        sEntry = { slot, total: 0, enchCount: 0, items: new Map() }
        slotMap.set(slot, sEntry)
      }
      sEntry.total++

      const enchs = Array.isArray(r.enchants) ? r.enchants : []
      if (enchs.length) {
        sEntry.enchCount++
        totalEnchOffers++
        const em = r.buyA === 'emerald' ? Number(r.buyACount || 0) : 0
        const sellItem = String(r.sell || '').trim()
        const isGear = sellItem && !sellItem.includes('enchanted book')
        if (isGear) {
          let g = gearMap.get(sellItem)
          if (!g) {
            g = { item: sellItem, count: 0, prices: [], sumEmeralds: 0, minEmeralds: null, maxEmeralds: null, enchCounts: new Map(), slot }
            gearMap.set(sellItem, g)
          }
          g.count++
          if (em > 0) {
            g.prices.push(em)
            g.sumEmeralds += em
            g.minEmeralds = g.minEmeralds == null ? em : Math.min(g.minEmeralds, em)
            g.maxEmeralds = g.maxEmeralds == null ? em : Math.max(g.maxEmeralds, em)
          }
          for (const e of enchs) {
            const ek = `${e.displayName || e.name || `Ench#${e.id}`} ${Number(e.lvl || 1)}`
            g.enchCounts.set(ek, (g.enchCounts.get(ek) || 0) + 1)
          }
        }

        for (const e of enchs) {
          const name = String(e.displayName || e.name || `Ench#${e.id}`)
          const lvl = Number(e.lvl || 1)
          const key = `${name} ${lvl}`

          let b = bookMap.get(key)
          if (!b) {
            b = {
              key,
              id: Number(e.id),
              name,
              lvl,
              count: 0,
              rollsSeen: 0,
              slot1Count: 0,
              slot3Count: 0,
              slot5Count: 0,
              slot7Count: 0,
              otherSlotCount: 0,
              prices: [],
              sumEmeralds: 0,
              minEmeralds: null,
              maxEmeralds: null
            }
            bookMap.set(key, b)
          }
          b.count++
          if (!seenBookThisRoll.has(key)) {
            b.rollsSeen++
            seenBookThisRoll.add(key)
          }
          if (slot === 1) b.slot1Count++
          else if (slot === 3) b.slot3Count++
          else if (slot === 5) b.slot5Count++
          else if (slot === 7) b.slot7Count++
          else b.otherSlotCount++

          if (em > 0) {
            b.prices.push(em)
            b.sumEmeralds += em
            b.minEmeralds = b.minEmeralds == null ? em : Math.min(b.minEmeralds, em)
            b.maxEmeralds = b.maxEmeralds == null ? em : Math.max(b.maxEmeralds, em)
          }

          let fam = familyMap.get(name)
          if (!fam) {
            fam = { name, id: Number(e.id), count: 0, rollsSeen: 0, levels: new Map() }
            familyMap.set(name, fam)
          }
          fam.count++
          if (!seenFamilyThisRoll.has(name)) {
            fam.rollsSeen++
            seenFamilyThisRoll.add(name)
          }
          fam.levels.set(lvl, (fam.levels.get(lvl) || 0) + 1)
        }
      } else {
        const buyPart = r.buyBCount > 0 && r.buyB
          ? `${r.buyACount} ${r.buyA} + ${r.buyBCount} ${r.buyB}`
          : `${r.buyACount} ${r.buyA}`
        const tradeLabel = `${buyPart} -> ${r.sellCount}x ${r.sell}`
        otherMap.set(tradeLabel, (otherMap.get(tradeLabel) || 0) + 1)
        sEntry.items.set(tradeLabel, (sEntry.items.get(tradeLabel) || 0) + 1)
      }
    }
  }

  const books = [...bookMap.values()].map((b) => {
    const sortedPrices = b.prices.slice().sort((a, c) => a - c)
    const medianEmeralds = sortedPrices.length
      ? sortedPrices[Math.floor(sortedPrices.length / 2)]
      : null
    const rollProbPct = Number(((b.rollsSeen / totalRolls) * 100).toFixed(2))
    const slot1ProbPct = Number(((b.slot1Count / totalRolls) * 100).toFixed(2))
    return {
      key: b.key,
      id: b.id,
      name: b.name,
      lvl: b.lvl,
      count: b.count,
      rollsSeen: b.rollsSeen,
      rollProbPct,
      slot1Count: b.slot1Count,
      slot1ProbPct,
      slot3Count: b.slot3Count,
      slot5Count: b.slot5Count,
      slot7Count: b.slot7Count,
      expectedRolls: b.rollsSeen ? Number((totalRolls / b.rollsSeen).toFixed(1)) : null,
      expectedSlot1Rolls: b.slot1Count ? Number((totalRolls / b.slot1Count).toFixed(1)) : null,
      minEmeralds: b.minEmeralds,
      medianEmeralds,
      maxEmeralds: b.maxEmeralds,
      avgEmeralds: b.prices.length ? Number((b.sumEmeralds / b.prices.length).toFixed(1)) : null
    }
  }).sort((a, b) => b.rollsSeen - a.rollsSeen || a.key.localeCompare(b.key))

  const families = [...familyMap.values()].map((f) => ({
    name: f.name,
    id: f.id,
    count: f.count,
    rollsSeen: f.rollsSeen,
    rollProbPct: Number(((f.rollsSeen / totalRolls) * 100).toFixed(2)),
    levels: [...f.levels.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([lvl, count]) => ({ lvl, count }))
  })).sort((a, b) => b.rollsSeen - a.rollsSeen)

  const slots = [...slotMap.values()]
    .sort((a, b) => a.slot - b.slot)
    .map((s) => ({
      slot: s.slot,
      total: s.total,
      enchCount: s.enchCount,
      enchPct: s.total ? Number(((s.enchCount / s.total) * 100).toFixed(1)) : 0,
      topItems: [...s.items.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([label, count]) => ({ label, count, pct: Number(((count / Math.max(1, s.total)) * 100).toFixed(1)) }))
    }))

  const otherTrades = [...otherMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, count]) => ({
      label,
      count,
      pct: Number(((count / totalRolls) * 100).toFixed(2))
    }))

  const recentRolls = records.slice(-25).reverse().map((rec) => ({
    t: rec.t,
    attempt: rec.attempt,
    villagerId: rec.villagerId,
    books: (rec.recipes || [])
      .filter((r) => r.enchants?.length)
      .map((r) => ({
        slot: r.slot,
        emeralds: r.buyACount,
        ench: r.enchants.map((e) => `${e.displayName} ${e.lvl}`).join(', ')
      }))
  }))

  const gearTrades = [...gearMap.values()].map((g) => {
    const sorted = g.prices.slice().sort((a, b) => a - b)
    const medianEmeralds = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null
    return {
      item: g.item,
      slot: g.slot,
      count: g.count,
      pct: Number(((g.count / totalRolls) * 100).toFixed(1)),
      minEmeralds: g.minEmeralds,
      medianEmeralds,
      maxEmeralds: g.maxEmeralds,
      avgEmeralds: g.prices.length ? Number((g.sumEmeralds / g.prices.length).toFixed(1)) : null,
      topEnchants: [...g.enchCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name, count]) => ({ name, count, pct: Number(((count / g.count) * 100).toFixed(1)) }))
    }
  }).sort((a, b) => b.count - a.count || a.item.localeCompare(b.item))

  return {
    selectedVariant,
    professions,
    totalRolls,
    totalEnchOffers,
    avgEnchPerRoll: Number((totalEnchOffers / totalRolls).toFixed(2)),
    rollsPerHour,
    durationMs,
    firstT,
    lastT,
    villagers,
    books,
    gearTrades,
    families,
    slots,
    otherTrades,
    recentRolls
  }
}

module.exports = { analyzeTradeSurvey }
