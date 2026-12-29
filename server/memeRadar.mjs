/**
 * On-chain Golden Dog (Meme Coin) Radar & Contract Security Auditor.
 * Uses free public APIs: DexScreener (live pools/txns), RugCheck (Solana), GoPlus Security (EVM/Solana).
 */

const SUPPORTED_CHAINS = new Set(['solana', 'bsc', 'base', 'ethereum']);

const GOPLUS_EVM_CHAIN_ID = {
  ethereum: '1',
  bsc: '56',
  base: '8453',
  arbitrum: '42161',
};

const GMGN_CHAIN_SLUG = {
  solana: 'sol',
  bsc: 'bsc',
  base: 'base',
  ethereum: 'eth',
};

let radarCache = { ts: 0, items: [] };

function buildGmgnUrl(chainId, tokenAddress) {
  const slug = GMGN_CHAIN_SLUG[chainId];
  if (!slug || !tokenAddress) return '';
  return `https://gmgn.ai/${slug}/token/${tokenAddress}`;
}

function normalizePairToMemeItem(pair) {
  const chainId = String(pair?.chainId || '').toLowerCase();
  const baseToken = pair?.baseToken || {};
  const tokenAddress = String(baseToken.address || '').trim();
  const symbol = String(baseToken.symbol || 'UNKNOWN').trim();
  const name = String(baseToken.name || symbol).trim();
  const priceUsd = parseFloat(pair?.priceUsd) || 0;
  const liquidityUsd = Number(pair?.liquidity?.usd) || 0;
  const fdv = Number(pair?.fdv) || Number(pair?.marketCap) || 0;
  const marketCap = Number(pair?.marketCap) || fdv;

  const volM5 = Number(pair?.volume?.m5) || 0;
  const volH1 = Number(pair?.volume?.h1) || 0;
  const volH6 = Number(pair?.volume?.h6) || 0;
  const volH24 = Number(pair?.volume?.h24) || 0;

  const chgM5 = Number(pair?.priceChange?.m5) || 0;
  const chgH1 = Number(pair?.priceChange?.h1) || 0;
  const chgH6 = Number(pair?.priceChange?.h6) || 0;
  const chgH24 = Number(pair?.priceChange?.h24) || 0;

  const buysM5 = Number(pair?.txns?.m5?.buys) || 0;
  const sellsM5 = Number(pair?.txns?.m5?.sells) || 0;
  const buysH1 = Number(pair?.txns?.h1?.buys) || 0;
  const sellsH1 = Number(pair?.txns?.h1?.sells) || 0;
  const txnsH1 = buysH1 + sellsH1;
  const buySellRatio1h = sellsH1 > 0 ? buysH1 / sellsH1 : buysH1 > 0 ? 3 : 1;
  const buySellRatio5m = sellsM5 > 0 ? buysM5 / sellsM5 : buysM5 > 0 ? 3 : 1;

  const createdMs = Number(pair?.pairCreatedAt) || 0;
  const ageHours = createdMs > 0 ? Math.max(0, (Date.now() - createdMs) / 3600000) : null;
  const liqToFdvPct = fdv > 0 ? (liquidityUsd / fdv) * 100 : 0;
  const volToLiq1h = liquidityUsd > 0 ? volH1 / liquidityUsd : 0;

  const socials = Array.isArray(pair?.info?.socials) ? pair.info.socials : [];
  const websites = Array.isArray(pair?.info?.websites) ? pair.info.websites : [];
  const socialCount = socials.length + websites.length;

  // Golden Dog Heuristic Score (0 - 100)
  let score = 35;

  // 1. Liquidity health (critical for avoiding instant rug / massive slippage)
  if (liquidityUsd >= 50000) score += 14;
  else if (liquidityUsd >= 20000) score += 8;
  else if (liquidityUsd < 10000) score -= 22;

  if (liqToFdvPct >= 10 && liqToFdvPct <= 60) score += 8;
  else if (liqToFdvPct < 3 && fdv > 100000) score -= 12;

  // 2. Early-stage golden FDV sweet spot ($80K - $15M)
  if (fdv >= 80000 && fdv <= 15_000_000) score += 10;
  else if (fdv > 100_000_000) score -= 8;

  // 3. Buy pressure & active flow
  if (buySellRatio1h >= 1.35 && buysH1 >= 40) score += 14;
  else if (buySellRatio1h >= 1.1 && buysH1 >= 20) score += 7;
  else if (buySellRatio1h < 0.75) score -= 12;

  if (buySellRatio5m >= 1.4 && buysM5 >= 8) score += 6;

  // 4. Volume turnover & momentum
  if (volToLiq1h >= 1.0 && volH1 >= 30000) score += 10;
  else if (volToLiq1h >= 0.4 && volH1 >= 10000) score += 5;

  if (chgH1 >= 15 && chgH1 <= 250) score += 8;
  else if (chgH1 > 300) score -= 6; // extreme chase risk
  else if (chgH1 < -30) score -= 10;

  // 5. Freshness + Social completeness
  if (ageHours !== null && ageHours <= 24) score += 5;
  if (socialCount >= 2) score += 4;

  score = Math.max(5, Math.min(98, Math.round(score)));

  let tag = 'watch';
  let tagLabel = '👀 观察盘口';
  let rationale = `1H 买卖比 ${buySellRatio1h.toFixed(2)} · 池子/市值比 ${liqToFdvPct.toFixed(1)}%`;

  if (liquidityUsd < 12000 || (liqToFdvPct < 3 && fdv > 200000)) {
    tag = 'risky';
    tagLabel = '⚠️ 薄池高危';
    rationale = `池子偏薄 ($${Math.round(liquidityUsd).toLocaleString()})，滑点与撤池风险极高`;
  } else if (score >= 76 && buySellRatio1h >= 1.25 && chgH1 > 0) {
    tag = 'golden_dog';
    tagLabel = '🐶 潜力金狗';
    rationale = `买盘占优 (${buysH1}买/${sellsH1}卖) · 1H 换手 ${volToLiq1h.toFixed(1)}x · 池子健康`;
  } else if (ageHours !== null && ageHours <= 12 && volH1 >= 25000 && chgM5 > 0) {
    tag = 'early_launch';
    tagLabel = '🚀 早期新盘';
    rationale = `开盘仅 ${ageHours.toFixed(1)}h · 1H 成交 $${(volH1 / 1000).toFixed(0)}K · 短线放量`;
  } else if (volToLiq1h >= 1.5 && txnsH1 >= 100) {
    tag = 'hot_turnover';
    tagLabel = '⚡ 高频换手';
    rationale = `1H 成交 ${txnsH1} 笔 · 资金博弈激烈，注意控仓与翻倍出本`;
  } else if (chgH1 <= -20) {
    tag = 'pullback';
    tagLabel = '🧊 急跌洗盘';
    rationale = `1H 回调 ${chgH1.toFixed(1)}%，观察是否缩量企稳再考虑右侧`;
  }

  return {
    chainId,
    dexId: String(pair?.dexId || ''),
    pairAddress: String(pair?.pairAddress || ''),
    tokenAddress,
    symbol,
    name,
    priceUsd,
    liquidityUsd,
    fdv,
    marketCap,
    liqToFdvPct,
    volM5,
    volH1,
    volH6,
    volH24,
    volToLiq1h,
    chgM5,
    chgH1,
    chgH6,
    chgH24,
    buysM5,
    sellsM5,
    buysH1,
    sellsH1,
    buySellRatio1h,
    buySellRatio5m,
    ageHours,
    socialCount,
    dexUrl: String(pair?.url || ''),
    gmgnUrl: buildGmgnUrl(chainId, tokenAddress),
    goldenScore: score,
    tag,
    tagLabel,
    rationale,
  };
}

export async function scanGoldenDogs(options, fetchTextFn) {
  const { chain = 'all', forceRefresh = false } = options || {};
  const now = Date.now();
  const chainFilter = String(chain || 'all').toLowerCase();

  if (!forceRefresh && radarCache.items.length > 0 && now - radarCache.ts < 25000) {
    const filtered =
      chainFilter === 'all'
        ? radarCache.items
        : radarCache.items.filter((x) => x.chainId === chainFilter);
    return {
      scannedAt: Math.floor(radarCache.ts / 1000),
      totalFound: filtered.length,
      items: filtered.slice(0, 45),
    };
  }

  const [boostsRes, profilesRes] = await Promise.allSettled([
    fetchTextFn('https://api.dexscreener.com/token-boosts/top/v1'),
    fetchTextFn('https://api.dexscreener.com/token-profiles/latest/v1'),
  ]);

  const addrMap = new Map();
  for (const r of [boostsRes, profilesRes]) {
    if (r.status !== 'fulfilled') continue;
    let arr = [];
    try {
      arr = JSON.parse(r.value || '[]');
    } catch {
      arr = [];
    }
    if (!Array.isArray(arr)) continue;
    for (const row of arr) {
      const cid = String(row?.chainId || '').toLowerCase();
      const addr = String(row?.tokenAddress || '').trim();
      if (!SUPPORTED_CHAINS.has(cid) || !addr) continue;
      if (!addrMap.has(`${cid}:${addr}`)) {
        addrMap.set(`${cid}:${addr}`, { chainId: cid, tokenAddress: addr });
      }
    }
  }

  const uniqueAddrs = Array.from(addrMap.values()).map((x) => x.tokenAddress);
  const batches = [];
  for (let i = 0; i < Math.min(60, uniqueAddrs.length); i += 28) {
    batches.push(uniqueAddrs.slice(i, i + 28));
  }

  const pairResults = await Promise.allSettled(
    batches.map((batch) =>
      fetchTextFn(
        `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(batch.join(','))}`
      )
    )
  );

  // Pick the highest-liquidity pair for each (chainId, tokenAddress)
  const bestPairByToken = new Map();
  for (const r of pairResults) {
    if (r.status !== 'fulfilled') continue;
    let json = {};
    try {
      json = JSON.parse(r.value || '{}');
    } catch {
      continue;
    }
    const pairs = Array.isArray(json?.pairs) ? json.pairs : [];
    for (const p of pairs) {
      const cid = String(p?.chainId || '').toLowerCase();
      const addr = String(p?.baseToken?.address || '').trim();
      if (!SUPPORTED_CHAINS.has(cid) || !addr) continue;
      const key = `${cid}:${addr}`;
      const liq = Number(p?.liquidity?.usd) || 0;
      const prev = bestPairByToken.get(key);
      if (!prev || liq > (Number(prev?.liquidity?.usd) || 0)) {
        bestPairByToken.set(key, p);
      }
    }
  }

  const items = Array.from(bestPairByToken.values())
    .map(normalizePairToMemeItem)
    .filter((x) => x.priceUsd > 0 && x.liquidityUsd >= 3000)
    .sort((a, b) => {
      if (b.goldenScore !== a.goldenScore) return b.goldenScore - a.goldenScore;
      return b.volH1 - a.volH1;
    });

  radarCache = { ts: now, items };
  const filtered =
    chainFilter === 'all' ? items : items.filter((x) => x.chainId === chainFilter);

  return {
    scannedAt: Math.floor(now / 1000),
    totalFound: filtered.length,
    items: filtered.slice(0, 45),
  };
}

export async function auditMemeContractSecurity(chainId, tokenAddress, fetchTextFn) {
  const cid = String(chainId || '').toLowerCase();
  const addr = String(tokenAddress || '').trim();
  const risks = [];
  let isHoneypot = false;
  let buyTaxPct = 0;
  let sellTaxPct = 0;
  let mintable = false;
  let freezable = false;
  let lpLockedPct = null;
  let top10Pct = null;
  let openSource = null;
  const sources = [];

  if (cid === 'solana') {
    const [rcRes, gpRes] = await Promise.allSettled([
      fetchTextFn(`https://api.rugcheck.xyz/v1/tokens/${encodeURIComponent(addr)}/report/summary`),
      fetchTextFn(
        `https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${encodeURIComponent(
          addr
        )}`
      ),
    ]);

    if (rcRes.status === 'fulfilled') {
      try {
        const rc = JSON.parse(rcRes.value || '{}');
        sources.push('RugCheck');
        if (typeof rc.lpLockedPct === 'number') lpLockedPct = rc.lpLockedPct;
        if (Array.isArray(rc.risks)) {
          for (const rk of rc.risks) {
            const label = rk?.name || rk?.description || '';
            if (label) risks.push(`[${rk?.level || 'warn'}] ${label}`);
            if (/mint authority/i.test(label)) mintable = true;
            if (/freeze authority/i.test(label)) freezable = true;
          }
        }
      } catch {
        // ignore parse error
      }
    }

    if (gpRes.status === 'fulfilled') {
      try {
        const gp = JSON.parse(gpRes.value || '{}');
        const node = gp?.result?.[addr] || gp?.result?.[addr.toLowerCase()];
        if (node) {
          sources.push('GoPlus');
          if (node.mintable?.status === '1') {
            mintable = true;
            risks.push('合约保留增发权限 (Mintable)');
          }
          if (node.freezable?.status === '1') {
            freezable = true;
            risks.push('合约保留冻结权限 (Freezable)');
          }
          if (node.closable?.status === '1') {
            risks.push('合约可关闭账户 (Closable)');
          }
          if (Array.isArray(node.holders) && node.holders.length > 0) {
            const sum10 = node.holders
              .slice(0, 10)
              .reduce((s, h) => s + (parseFloat(h.percent) || 0) * 100, 0);
            top10Pct = Number(sum10.toFixed(1));
            if (top10Pct >= 50) risks.push(`前10地址持仓过集中 (${top10Pct}%)`);
          }
        }
      } catch {
        // ignore
      }
    }
  } else if (GOPLUS_EVM_CHAIN_ID[cid]) {
    try {
      const txt = await fetchTextFn(
        `https://api.gopluslabs.io/api/v1/token_security/${GOPLUS_EVM_CHAIN_ID[cid]}?contract_addresses=${encodeURIComponent(
          addr.toLowerCase()
        )}`
      );
      const gp = JSON.parse(txt || '{}');
      const node = gp?.result?.[addr.toLowerCase()] || gp?.result?.[addr];
      if (node) {
        sources.push('GoPlus');
        if (node.is_honeypot === '1') {
          isHoneypot = true;
          risks.push('☠ 检测到貔貅盘 (Honeypot)，买入后无法卖出！');
        }
        buyTaxPct = Number(((parseFloat(node.buy_tax) || 0) * 100).toFixed(1));
        sellTaxPct = Number(((parseFloat(node.sell_tax) || 0) * 100).toFixed(1));
        if (buyTaxPct > 10 || sellTaxPct > 10) {
          risks.push(`高额交易税 (买 ${buyTaxPct}% / 卖 ${sellTaxPct}%)`);
        }
        if (node.is_mintable === '1') {
          mintable = true;
          risks.push('合约可增发代币 (Mintable)');
        }
        if (node.cannot_sell_all === '1') {
          risks.push('限制全部卖出 (Cannot Sell All)');
        }
        if (node.is_blacklisted === '1') {
          freezable = true;
          risks.push('存在黑名单拉黑机制');
        }
        if (node.is_open_source === '0') {
          openSource = false;
          risks.push('合约未开源');
        } else if (node.is_open_source === '1') {
          openSource = true;
        }
        if (Array.isArray(node.holders) && node.holders.length > 0) {
          const sum10 = node.holders
            .slice(0, 10)
            .reduce((s, h) => s + (parseFloat(h.percent) || 0) * 100, 0);
          top10Pct = Number(sum10.toFixed(1));
          if (top10Pct >= 50) risks.push(`前10地址持仓过集中 (${top10Pct}%)`);
        }
      }
    } catch {
      // ignore
    }
  }

  const dedupRisks = Array.from(new Set(risks));
  let safeLevel = 'safe';
  if (isHoneypot || sellTaxPct >= 20 || (mintable && freezable)) {
    safeLevel = 'danger';
  } else if (dedupRisks.length > 0) {
    safeLevel = 'warn';
  }

  const summary =
    safeLevel === 'danger'
      ? '☠ 致命风险：疑似貔貅/高税/双权限未弃，严禁冲入！'
      : safeLevel === 'warn'
      ? `⚠️ 存在 ${dedupRisks.length} 项合约/筹码风险，仅限极轻仓博弈`
      : sources.length > 0
      ? `✅ 合约基础体检通过 (${sources.join(' + ')})`
      : 'ℹ️ 暂无第三方合约审计记录，请人工核对池子与权限';

  return {
    safeLevel,
    isHoneypot,
    buyTaxPct,
    sellTaxPct,
    mintable,
    freezable,
    lpLockedPct,
    top10Pct,
    openSource,
    risks: dedupRisks,
    sources,
    summary,
  };
}

export async function inspectMemeTokenByQuery(query, fetchTextFn) {
  const q = String(query || '').trim();
  if (!q) throw new Error('请输入合约地址 (CA) 或代币名称');

  const looksLikeAddress =
    /^0x[a-fA-F0-9]{40}$/.test(q) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q);

  const url = looksLikeAddress
    ? `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(q)}`
    : `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(q)}`;

  const txt = await fetchTextFn(url);
  const json = JSON.parse(txt || '{}');
  const pairs = (Array.isArray(json?.pairs) ? json.pairs : []).sort(
    (a, b) => (Number(b?.liquidity?.usd) || 0) - (Number(a?.liquidity?.usd) || 0)
  );
  if (pairs.length === 0) {
    throw new Error(`DexScreener 未找到与「${q}」匹配的链上交易对`);
  }

  const topPair = pairs[0];
  const token = normalizePairToMemeItem(topPair);
  const security = await auditMemeContractSecurity(token.chainId, token.tokenAddress, fetchTextFn);

  // Adjust goldenScore by contract security
  let adjustedScore = token.goldenScore;
  if (security.isHoneypot) {
    adjustedScore = 0;
    token.tag = 'honeypot';
    token.tagLabel = '☠ 貔貅高危';
  } else if (security.safeLevel === 'danger') {
    adjustedScore = Math.min(15, adjustedScore);
    token.tag = 'risky';
    token.tagLabel = '☠ 合约高危';
  } else if (security.safeLevel === 'warn') {
    adjustedScore = Math.max(10, adjustedScore - 15);
  } else if (security.lpLockedPct !== null && security.lpLockedPct >= 90) {
    adjustedScore = Math.min(99, adjustedScore + 5);
  }
  token.goldenScore = adjustedScore;

  return { token, security };
}
