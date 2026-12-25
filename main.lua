-- jimbo_jokers / main.lua
-- 小丑镇 · 新小丑合集（29 张）

local MOD_PREFIX = 'jbjk'
local function K(name) return 'j_' .. MOD_PREFIX .. '_' .. name end

local M = {}
_G.JIMBO_JOKERS = M

-- ============================================================
-- 图集
-- ============================================================
SMODS.Atlas {
    key = 'jk_atlas',
    path = 'jk_atlas.png',
    px = 71,
    py = 95,
}

-- ============================================================
-- 通用工具
-- ============================================================
local function in_jokers(key)
    if not (G and G.jokers and G.jokers.cards) then return nil end
    for _, c in ipairs(G.jokers.cards) do
        local k = c.config and c.config.center and c.config.center.key
        if k == key then return c end
    end
    return nil
end

local function has_active_joker(key)
    if not (G and G.jokers and G.jokers.cards) then return false end
    for _, c in ipairs(G.jokers.cards) do
        local k = c.config and c.config.center and c.config.center.key
        if k == key and not c.debuff then return true end
    end
    return false
end

local function has_multi_finger() return has_active_joker(K('multi_finger')) end
local function has_slot_machine() return has_active_joker(K('slot_machine')) end

local function jk_state()
    if not (G and G.GAME) then return nil end
    if type(G.GAME.jimbo_jk) ~= 'table' then G.GAME.jimbo_jk = {} end
    return G.GAME.jimbo_jk
end

-- 魔盒附加在当前盲注上的限制条件（优先挂在盲注对象上，新盲注自动失效）
local function active_magic_restrict()
    if not (G and G.GAME) then return nil end
    local b = G.GAME.blind
    if b and type(b.jbjk_restrict) == 'table' then
        return b.jbjk_restrict
    end
    local st = G.GAME.jimbo_jk
    local r = st and st.magic_restrict
    if type(r) == 'table'
        and (r.round == nil or G.GAME.round == r.round)
        and (r.ante == nil or not G.GAME.round_resets or G.GAME.round_resets.ante == r.ante) then
        return r
    end
    return nil
end

local function joker_slots_total()
    local j = G and G.jokers
    if not (j and j.config) then return 0 end
    local cfg = j.config
    if cfg.card_limits and type(cfg.card_limits.total_slots) == 'number' then
        return cfg.card_limits.total_slots
    end
    return cfg.card_limit or 5
end

local function has_free_joker_slot()
    local total = joker_slots_total()
    local n = (G and G.jokers and #G.jokers.cards) or 0
    return n < total, n, total
end

local function destroy_joker_soon(card)
    if not (card and G and G.E_MANAGER) then return end
    G.E_MANAGER:add_event(Event({
        func = function()
            if not card then return true end
            pcall(play_sound, 'tarot1')
            card.T.r = -0.2
            pcall(function() card:juice_up(0.3, 0.4) end)
            if card.states and card.states.drag then card.states.drag.is = true end
            if card.children and card.children.center and card.children.center.pinch then
                card.children.center.pinch.x = true
            end
            G.E_MANAGER:add_event(Event({
                trigger = 'after',
                delay = 0.3,
                blockable = false,
                func = function()
                    if G.jokers then G.jokers:remove_card(card) end
                    if card.remove then pcall(function() card:remove() end) end
                    return true
                end,
            }))
            return true
        end,
    }))
end

local function refresh_hand_limit()
    if not (G and G.hand and G.hand.config) then return end
    local n = (has_multi_finger() or has_slot_machine()) and 99 or 5
    G.hand.config.highlighted_limit = n
end

local function install_handlimit_hooks()
    if not (G and G.FUNCS) or G.FUNCS.__jbjk_handlimit then return end
    if type(G.FUNCS.can_play) ~= 'function' or type(G.FUNCS.can_discard) ~= 'function'
        or type(G.FUNCS.get_poker_hand_info) ~= 'function' then return end
    G.FUNCS.__jbjk_handlimit = true

    G.FUNCS.can_play = function(e)
        refresh_hand_limit()
        local n = (G.hand and #G.hand.highlighted) or 0
        local restrict = active_magic_restrict()
        local need_five = restrict and restrict.kind == 'psychic'
        if restrict and restrict.kind == 'needle' and G.GAME.current_round
            and (G.GAME.current_round.hands_left or 0) > 1 then
            G.GAME.current_round.hands_left = 1
        end
        local ok_n = n > 0 and (n <= 5 or has_multi_finger()) and (not need_five or n == 5)
        if not ok_n or (G.GAME.blind and G.GAME.blind.block_play) then
            e.config.colour = G.C.UI.BACKGROUND_INACTIVE
            e.config.button = nil
        else
            e.config.colour = G.C.BLUE
            e.config.button = 'play_cards_from_highlighted'
        end
    end

    G.FUNCS.can_discard = function(e)
        refresh_hand_limit()
        local n = (G.hand and #G.hand.highlighted) or 0
        local ok_n = n > 0 and (n <= 5 or has_slot_machine())
        local restrict = active_magic_restrict()
        local no_discard = restrict and restrict.kind == 'water'
        if not ok_n or no_discard or (G.GAME.current_round and G.GAME.current_round.discards_left <= 0) then
            e.config.colour = G.C.UI.BACKGROUND_INACTIVE
            e.config.button = nil
        else
            e.config.colour = G.C.RED
            e.config.button = 'discard_cards_from_highlighted'
        end
    end

    if type(G.FUNCS.get_poker_hand_info) == 'function' then
        local orig_get = G.FUNCS.get_poker_hand_info
        G.FUNCS.get_poker_hand_info = function(_cards)
            if _cards and #_cards > 5 and has_multi_finger() then
                local high = get_highest(_cards)
                local poker_hands = {
                    ['Flush Five'] = {}, ['Flush House'] = {}, ['Five of a Kind'] = {},
                    ['Straight Flush'] = {}, ['Four of a Kind'] = {}, ['Full House'] = {},
                    ['Flush'] = {}, ['Straight'] = {}, ['Three of a Kind'] = {},
                    ['Two Pair'] = {}, ['Pair'] = {}, ['High Card'] = high,
                    top = high,
                }
                return 'High Card', localize('High Card', 'poker_hands'), poker_hands, (high and high[1]) or {}, 'High Card'
            end
            return orig_get(_cards)
        end
    end
end

local function schedule_hand_limit_refresh()
    pcall(install_handlimit_hooks)
    if G and G.E_MANAGER then
        G.E_MANAGER:add_event(Event({
            trigger = 'immediate',
            func = function() pcall(refresh_hand_limit); return true end,
        }))
    else
        pcall(refresh_hand_limit)
    end
end

pcall(install_handlimit_hooks)

local function btc_state()
    return G and G.GAME and G.GAME.jimbo_btc
end

local function stocks_state()
    return G and G.GAME and G.GAME.jimbo_stocks
end

local PARTS_HASH = { gpu = 12, j1 = 25, l2 = 45, q9 = 90, w5 = 180 }
local PART_ORDER = { 'gpu', 'j1', 'l2', 'q9', 'w5' }

local function base_hashrate(s)
    if not (s and s.parts) then return 0 end
    local h = 0
    for id, v in pairs(PARTS_HASH) do
        h = h + (s.parts[id] or 0) * v
    end
    return h
end

local function effective_hashrate(s)
    local h = base_hashrate(s)
    local hk = rawget(_G, 'JIMBO_JOKER_HOOKS')
    if hk and type(hk.hash_mult) == 'function' then
        local ok, v = pcall(hk.hash_mult)
        if ok and type(v) == 'number' and v > 0 then h = h * v end
    end
    return math.floor(h + 0.5)
end

-- 持仓股票数量
local function held_count()
    local s = stocks_state()
    local n = 0
    if s and s.hold then
        for _, h in pairs(s.hold) do
            if (h.qty or 0) > 0 then n = n + 1 end
        end
    end
    return n
end

-- 香蕉家族（受蕉神小丑影响）
local BANANA_FAMILY = {
    ['j_gros_michel'] = true,
    ['j_cavendish'] = true,
    [K('wild_banana')] = true,
    [K('undead_mac')] = true,
}

-- ============================================================
-- 1. 伶人（普通）：+10 倍率，每有一张名字含「小丑」的小丑牌 −2 倍率
-- ============================================================
SMODS.Joker {
    key = 'lingren',
    config = { extra = { base = 10, step = 2 } },
    loc_txt = {
        name = '伶人',
        text = {
            '{C:mult}+10{} 倍率',
            '每有一张名字里含「小丑」的小丑牌',
            '{C:mult}−2{} 倍率（最低 0）',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 0, y = 0 },
    rarity = 1,
    cost = 4,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.joker_main then
            local n = 0
            for _, j in ipairs(G.jokers.cards) do
                local key = j.config and j.config.center and j.config.center.key
                if key then
                    local ok, nm = pcall(localize, { type = 'name_text', key = key, set = 'Joker' })
                    if ok and type(nm) == 'string' and nm:find('小丑', 1, true) then
                        n = n + 1
                    end
                end
            end
            local m = card.ability.extra.base - card.ability.extra.step * n
            if m < 0 then m = 0 end
            if m > 0 then
                return {
                    message = localize { type = 'variable', key = 'a_mult', vars = { m } },
                    mult_mod = m,
                }
            end
        end
    end,
}

-- ============================================================
-- 2. 亡灵大麦克（稀有）：X2 倍率，每次出牌 1/6 概率死亡，下个盲注重生
-- ============================================================
local function queue_undead_respawn(card)
    local st = G.GAME.jimbo_jk
    if not st then st = {}; G.GAME.jimbo_jk = st end
    st.respawn = st.respawn or {}
    st.respawn[#st.respawn + 1] = {
        key = card.config.center.key,
        edition = card.edition and card.edition.type or nil,
    }
end

function M.respawn_undead()
    if not (G and G.GAME and G.jokers) then return end
    local st = G.GAME.jimbo_jk
    if not (st and st.respawn and #st.respawn > 0) then return end
    for i = #st.respawn, 1, -1 do
        if #G.jokers.cards >= G.jokers.config.card_limit then break end
        local d = table.remove(st.respawn, i)
        if d and d.key and G.P_CENTERS[d.key] then
            local ok, newc = pcall(add_joker, d.key, d.edition or nil)
            if ok and newc then
                local ok2, nm = pcall(localize, { type = 'name_text', key = d.key, set = 'Joker' })
                G.E_MANAGER:add_event(Event({
                    trigger = 'immediate',
                    func = function()
                        pcall(card_eval_status_text, newc, 'extra', nil, nil, nil, {
                            message = '重生', colour = G.C.PURPLE,
                        })
                        return true
                    end,
                }))
                print('[jimbo_jokers] respawn: ' .. tostring(ok2 and nm or d.key))
            end
        end
    end
end

SMODS.Joker {
    key = 'undead_mac',
    config = { extra = { Xmult = 2, odds = 6 } },
    loc_txt = {
        name = '亡灵大麦克',
        text = {
            '{X:mult,C:white}X2{} 倍率',
            '每次出牌有 1/6 概率死亡',
            '下个盲注开始时重生',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 1, y = 0 },
    rarity = 3,
    cost = 5,
    blueprint_compat = true,
    eternal_compat = false,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.joker_main then
            local x = card.ability.extra.Xmult
            local bonus = card.ability.jk_banana_mult or 0
            local ret = {
                message = localize { type = 'variable', key = 'a_xmult', vars = { x } },
                Xmult_mod = x,
            }
            if bonus > 0 then
                ret.mult_mod = bonus
                ret.message = 'X' .. x .. ' · +' .. bonus .. ' 倍率'
            end
            return ret
        end
        if context.after and not context.blueprint and context.cardarea == G.jokers then
            local odds = card.ability.extra.odds
            if pseudorandom('jbjk_undead_mac') < (G.GAME.probabilities.normal or 1) / odds then
                queue_undead_respawn(card)
                local c = card
                G.E_MANAGER:add_event(Event({
                    func = function()
                        play_sound('tarot1')
                        c.T.r = -0.2
                        c:juice_up(0.3, 0.4)
                        c.states.drag.is = true
                        c.children.center.pinch.x = true
                        G.E_MANAGER:add_event(Event({
                            trigger = 'after',
                            delay = 0.3,
                            blockable = false,
                            func = function()
                                G.jokers:remove_card(c)
                                c:remove()
                                return true
                            end,
                        }))
                        return true
                    end,
                }))
                return { message = '死亡', colour = G.C.RED }
            end
        end
    end,
}

-- ============================================================
-- 3. 蕉神小丑（传说）：选中盲注生成随机香蕉小丑，盲注结束所有香蕉小丑 +5 倍率
-- ============================================================
SMODS.Joker {
    key = 'banana_god',
    config = { extra = { gain = 5 } },
    loc_txt = {
        name = '蕉神小丑',
        text = {
            '选中盲注时，生成一张随机香蕉小丑',
            '（不会生成蕉神自己）',
            '每个盲注结束时，香蕉小丑永久',
            '{C:mult}+5{} 倍率（不含蕉神自己）',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 2, y = 0 },
    rarity = 4,
    cost = 20,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.setting_blind and not context.blueprint then
            if G.jokers and #G.jokers.cards < G.jokers.config.card_limit then
                local pool = {}
                for k in pairs(BANANA_FAMILY) do
                    if G.P_CENTERS[k] then pool[#pool + 1] = k end
                end
                table.sort(pool)
                if #pool > 0 then
                    local pick = pool[math.random(#pool)]
                    local ok, newc = pcall(add_joker, pick)
                    if ok and newc then
                        return { message = '蕉神赐蕉', colour = G.C.GREEN }
                    end
                end
            end
        end
        if context.end_of_round and not context.individual and not context.repetition and not context.blueprint then
            local gain = card.ability.extra.gain
            local n = 0
            for _, j in ipairs(G.jokers.cards) do
                local k = j.config and j.config.center and j.config.center.key
                if BANANA_FAMILY[k] then
                    j.ability.jk_banana_mult = (j.ability.jk_banana_mult or 0) + gain
                    n = n + 1
                end
            end
            if n > 0 then
                return { message = '香蕉 +' .. gain, colour = G.C.GREEN }
            end
        end
    end,
}

-- 让原版大麦克 / 卡文迪许吃到 jk_banana_mult
local orig_calculate_joker = Card.calculate_joker
function Card:calculate_joker(context, ...)
    local ret, post = orig_calculate_joker(self, context, ...)
    if context and context.joker_main and not context.blueprint and self.ability then
        local extra = self.ability.jk_banana_mult
        if type(extra) == 'number' and extra > 0 then
            local k = self.config and self.config.center and self.config.center.key
            if k == 'j_gros_michel' or k == 'j_cavendish' then
                if type(ret) == 'table' then
                    ret.mult_mod = (tonumber(ret.mult_mod) or 0) + extra
                    ret.message = localize { type = 'variable', key = 'a_mult', vars = { ret.mult_mod } }
                else
                    ret = {
                        mult_mod = extra,
                        message = localize { type = 'variable', key = 'a_mult', vars = { extra } },
                        card = self,
                    }
                end
            end
        end
    end
    return ret, post
end

-- ============================================================
-- 4. 跳棋（罕见）：跳过盲注得该盲注奖励；搜打撤里可跳一层（冷却，进撤离点恢复）
-- ============================================================
SMODS.Joker {
    key = 'checkers',
    config = {},
    loc_txt = {
        name = '跳棋',
        text = {
            '跳过盲注时，获得该盲注的过关奖励金',
            '搜打撤：在地图上可跳过一个房间（之后冷却）',
            '进入撤离点后恢复',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 3, y = 0 },
    rarity = 2,
    cost = 5,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.skip_blind and not context.blueprint then
            local to = G.GAME and G.GAME.blind_on_deck or 'Big'
            local amt = 3
            if to == 'Boss' then amt = 4 elseif to == 'Small' then amt = 5 end
            return { dollars = amt, message = '$' .. amt, colour = G.C.MONEY }
        end
    end,
}

-- ============================================================
-- 5. 数字小丑（罕见）：出牌全是数字牌（2-10，至少 3 张）得 0.0001 BTC
-- ============================================================
SMODS.Joker {
    key = 'number_joker',
    config = { extra = { btc = 0.0001, min_cards = 3 } },
    loc_txt = {
        name = '数字小丑',
        text = {
            '打出的牌全是数字牌（2–10，至少 3 张）时',
            '获得 {C:gold}0.0001 比特币{}',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 4, y = 0 },
    rarity = 2,
    cost = 5,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.before and not context.blueprint then
            local hand = context.full_hand or {}
            if #hand < card.ability.extra.min_cards then return end
            for _, c in ipairs(hand) do
                local id = c:get_id()
                if not (id and id >= 2 and id <= 10) then return end
            end
            local bm = rawget(_G, 'JIMBO_PANELS') and _G.JIMBO_PANELS.jimbo_btc
            local s = bm and bm.ensure and bm.ensure()
            if s then
                local q = card.ability.extra.btc
                s.btc = (s.btc or 0) + q
                s.total_mined = (s.total_mined or 0) + q
                return { message = string.format('+%.4f BTC', q), colour = G.C.MONEY }
            end
        end
    end,
}

-- ============================================================
-- 6. 股神小丑（稀有）：盲注结束按持仓当日涨跌永久增减倍率（追涨）
-- ============================================================
SMODS.Joker {
    key = 'stock_god',
    config = { extra = { mult = 0, up = 2, down = 1 } },
    loc_txt = {
        name = '股神小丑',
        text = {
            '盲注结束时，持仓中当日上涨的股票每只永久 {C:mult}+2{} 倍率',
            '下跌的每只 {C:mult}−1{}（最低 0）',
            '当前 {C:mult}+#1#{} 倍率',
        },
    },
    loc_vars = function(self, info_queue, card)
        local m = (card and card.ability and card.ability.extra and card.ability.extra.mult) or 0
        return { vars = { m } }
    end,
    atlas = 'jk_atlas',
    pos = { x = 5, y = 0 },
    rarity = 3,
    cost = 6,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.joker_main then
            local m = card.ability.extra.mult or 0
            if m > 0 then
                return {
                    message = localize { type = 'variable', key = 'a_mult', vars = { m } },
                    mult_mod = m,
                }
            end
        end
        if context.end_of_round and not context.individual and not context.repetition and not context.blueprint then
            local s = stocks_state()
            if s and s.hold and s.m then
                local ups, downs = 0, 0
                for t, h in pairs(s.hold) do
                    if (h.qty or 0) > 0 and s.m[t] then
                        local m = s.m[t]
                        local price, prev = m.price or 0, m.prev or 0
                        if price > prev then ups = ups + 1
                        elseif price < prev then downs = downs + 1 end
                    end
                end
                local delta = ups * card.ability.extra.up - downs * card.ability.extra.down
                if delta ~= 0 then
                    local old = card.ability.extra.mult or 0
                    local nm = math.max(0, old + delta)
                    delta = nm - old
                    card.ability.extra.mult = nm
                    if delta ~= 0 then
                        return {
                            message = (delta > 0 and '+' or '') .. delta .. ' 倍率',
                            colour = delta > 0 and G.C.RED or G.C.BLUE,
                        }
                    end
                end
            end
        end
    end,
}

-- ============================================================
-- 7. 挖矿小丑（普通）：每 25 点算力 +2 倍率
-- ============================================================
SMODS.Joker {
    key = 'miner_joker',
    config = { extra = { per = 25, mult = 2 } },
    loc_txt = {
        name = '挖矿小丑',
        text = {
            '每有 25 点算力，{C:mult}+2{} 倍率',
            '当前 {C:mult}+#1#{} 倍率',
        },
    },
    loc_vars = function(self, info_queue, card)
        local hr = effective_hashrate(btc_state())
        return { vars = { math.floor(hr / 25) * 2 } }
    end,
    atlas = 'jk_atlas',
    pos = { x = 6, y = 0 },
    rarity = 1,
    cost = 4,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.joker_main then
            local hr = effective_hashrate(btc_state())
            local m = math.floor(hr / card.ability.extra.per) * card.ability.extra.mult
            if m > 0 then
                return {
                    message = localize { type = 'variable', key = 'a_mult', vars = { m } },
                    mult_mod = m,
                }
            end
        end
    end,
}

-- ============================================================
-- 8. 超频小丑（稀有）：挖矿产出 X2，每盲注结束 1/4 概率烧掉一台最便宜的矿机
-- ============================================================
SMODS.Joker {
    key = 'overclock_joker',
    config = { extra = { odds = 4 } },
    loc_txt = {
        name = '超频小丑',
        text = {
            '挖矿产出翻倍',
            '每个盲注结束有 1/4 概率烧掉一台最便宜的矿机',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 7, y = 0 },
    rarity = 3,
    cost = 6,
    blueprint_compat = false,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
}

-- ============================================================
-- 9. 钻石手（罕见）：每盲注结束若仍持有 BTC，永久 +2 倍率；清仓归零
-- ============================================================
SMODS.Joker {
    key = 'diamond_hands',
    config = { extra = { mult = 0, gain = 2 } },
    loc_txt = {
        name = '钻石手',
        text = {
            '每个盲注结束时若仍持有比特币，永久 {C:mult}+2{} 倍率',
            '清仓则加成清零',
            '当前 {C:mult}+#1#{} 倍率',
        },
    },
    loc_vars = function(self, info_queue, card)
        local m = (card and card.ability and card.ability.extra and card.ability.extra.mult) or 0
        return { vars = { m } }
    end,
    atlas = 'jk_atlas',
    pos = { x = 8, y = 0 },
    rarity = 2,
    cost = 5,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.joker_main then
            local m = card.ability.extra.mult or 0
            if m > 0 then
                return {
                    message = localize { type = 'variable', key = 'a_mult', vars = { m } },
                    mult_mod = m,
                }
            end
        end
        if context.end_of_round and not context.individual and not context.repetition and not context.blueprint then
            local s = btc_state()
            local has = s and (s.btc or 0) > 1e-8
            if has then
                local gain = card.ability.extra.gain
                card.ability.extra.mult = (card.ability.extra.mult or 0) + gain
                return { message = '+' .. gain .. ' 倍率', colour = G.C.RED }
            elseif (card.ability.extra.mult or 0) > 0 then
                card.ability.extra.mult = 0
                return { message = '清仓 · 加成清零', colour = G.C.BLUE }
            end
        end
    end,
}

-- ============================================================
-- 10. 中本聪（传说）：算力翻倍；每盲注结束额外 0.001 BTC
-- ============================================================
SMODS.Joker {
    key = 'satoshi',
    config = { extra = { btc = 0.001 } },
    loc_txt = {
        name = '中本聪',
        text = {
            '算力翻倍',
            '每个盲注结束额外获得 {C:gold}0.001 比特币{}',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 9, y = 0 },
    rarity = 4,
    cost = 20,
    blueprint_compat = false,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
}

-- ============================================================
-- 11. 基金经理（罕见）：每盲注结束每只持仓股票给 $3
-- ============================================================
SMODS.Joker {
    key = 'fund_manager',
    config = { extra = { dollars = 3 } },
    loc_txt = {
        name = '基金经理',
        text = {
            '每个盲注结束，每只持仓股票获得 {C:gold}$3{}',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 0, y = 1 },
    rarity = 2,
    cost = 5,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.end_of_round and not context.individual and not context.repetition and not context.blueprint then
            local n = held_count()
            if n > 0 then
                local amt = n * card.ability.extra.dollars
                return { dollars = amt, message = '$' .. amt, colour = G.C.MONEY }
            end
        end
    end,
}

-- ============================================================
-- 12. 满仓小丑（罕见）：持有 ≥3 种不同股票时 X2 倍率
-- ============================================================
SMODS.Joker {
    key = 'full_position',
    config = { extra = { need = 3, Xmult = 2 } },
    loc_txt = {
        name = '满仓小丑',
        text = {
            '持有至少 3 种不同股票时',
            '{X:mult,C:white}X2{} 倍率',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 1, y = 1 },
    rarity = 2,
    cost = 5,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.joker_main then
            if held_count() >= card.ability.extra.need then
                return {
                    message = localize { type = 'variable', key = 'a_xmult', vars = { card.ability.extra.Xmult } },
                    Xmult_mod = card.ability.extra.Xmult,
                }
            end
        end
    end,
}

-- ============================================================
-- 13. 空仓王（普通）：不持有任何股票时 +12 倍率
-- ============================================================
SMODS.Joker {
    key = 'empty_position',
    config = { extra = { mult = 12 } },
    loc_txt = {
        name = '空仓王',
        text = {
            '没有持有任何股票时',
            '{C:mult}+12{} 倍率',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 2, y = 1 },
    rarity = 1,
    cost = 4,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.joker_main then
            if held_count() == 0 then
                return {
                    message = localize { type = 'variable', key = 'a_mult', vars = { card.ability.extra.mult } },
                    mult_mod = card.ability.extra.mult,
                }
            end
        end
    end,
}

-- ============================================================
-- 14. 波段小丑（稀有）：每次盈利卖出股票永久 +2 倍率
-- ============================================================
SMODS.Joker {
    key = 'swing_trader',
    config = { extra = { mult = 0, gain = 2 } },
    loc_txt = {
        name = '波段小丑',
        text = {
            '每次盈利卖出股票，永久 {C:mult}+2{} 倍率',
            '当前 {C:mult}+#1#{} 倍率',
        },
    },
    loc_vars = function(self, info_queue, card)
        local m = (card and card.ability and card.ability.extra and card.ability.extra.mult) or 0
        return { vars = { m } }
    end,
    atlas = 'jk_atlas',
    pos = { x = 3, y = 1 },
    rarity = 3,
    cost = 6,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.joker_main then
            local m = card.ability.extra.mult or 0
            if m > 0 then
                return {
                    message = localize { type = 'variable', key = 'a_mult', vars = { m } },
                    mult_mod = m,
                }
            end
        end
    end,
}

-- ============================================================
-- 15. 空投小丑（罕见）：每盲注开始若消耗牌槽有空位，随机给一张星球/塔罗/幻灵
-- ============================================================
SMODS.Joker {
    key = 'airdrop',
    config = {},
    loc_txt = {
        name = '空投小丑',
        text = {
            '每个盲注开始，若消耗牌槽有空位',
            '随机获得一张星球、塔罗或幻灵牌',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 4, y = 1 },
    rarity = 2,
    cost = 5,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.setting_blind and not context.blueprint then
            if G.consumeables and #G.consumeables.cards < G.consumeables.config.card_limit then
                local sets = { 'Planet', 'Tarot', 'Spectral' }
                local set = sets[math.random(#sets)]
                local pool = {}
                for _, c in ipairs(G.P_CENTER_POOLS[set] or {}) do
                    if c.key and c.key ~= 'c_soul' and c.unlocked ~= false and not c.omit then
                        pool[#pool + 1] = c.key
                    end
                end
                if #pool > 0 then
                    local key = pool[math.random(#pool)]
                    local made = nil
                    local ok = pcall(function()
                        local c2 = create_card(set, G.consumeables, nil, nil, true, nil, key)
                        if c2 then
                            G.consumeables:emplace(c2)
                            c2:add_to_deck()
                            made = c2
                        end
                    end)
                    if ok and made then
                        local okn, nm = pcall(localize, { type = 'name_text', key = key, set = set })
                        return { message = tostring(okn and nm or '空投'), colour = G.C.BLUE }
                    end
                end
            end
        end
    end,
}

-- ============================================================
-- 16. 带货主播（罕见）：每使用一张塔罗或幻灵牌得 $3
-- ============================================================
SMODS.Joker {
    key = 'live_seller',
    config = { extra = { dollars = 3 } },
    loc_txt = {
        name = '带货主播',
        text = {
            '每使用一张塔罗或幻灵牌',
            '获得 {C:gold}$3{}',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 5, y = 1 },
    rarity = 2,
    cost = 5,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.using_consumeable and not context.blueprint then
            local used = context.consumeable
            local set = used and used.config and used.config.center and used.config.center.set
            if set == 'Tarot' or set == 'Spectral' then
                local d = card.ability.extra.dollars
                return { dollars = d, message = '$' .. d, colour = G.C.MONEY }
            end
        end
    end,
}

-- ============================================================
-- 17. 黄牛小丑（普通）：商店小丑/消耗牌/卡包与刷新费用 −25%
-- ============================================================
local function scalper_active()
    return in_jokers(K('scalper')) ~= nil
end

local function refresh_prices_soon()
    if not (G and G.E_MANAGER) then return end
    G.E_MANAGER:add_event(Event({
        trigger = 'immediate',
        func = function()
            if G.I and G.I.CARD then
                for _, v in pairs(G.I.CARD) do
                    if v.set_cost then v:set_cost() end
                end
            end
            if G.GAME and G.GAME.current_round and type(calculate_reroll_cost) == 'function' then
                pcall(calculate_reroll_cost, true)
            end
            return true
        end,
    }))
end

local function is_bacteria_card(card)
    return card and card.config and card.config.center and card.config.center.key == K('bacteria')
end

local function make_bacteria_negative(card)
    if not is_bacteria_card(card) then return end
    if card.ability then
        card.ability.card_limit = card.ability.card_limit or 0
        card.ability.extra_slots_used = card.ability.extra_slots_used or 0
    end
    if not (card.edition and card.edition.negative) then
        pcall(function() card:set_edition({ negative = true }, true, true) end)
    end
    -- 每张细菌固定只提供 1 个额外槽，避免读档/重复施加牌版时累计成 2
    if card.ability then
        card.ability.card_limit = 1
        card.ability.extra_slots_used = 0
    end
end

-- 槽位账目归一化：修复细菌/其它卡残留的额外槽，避免卖光后仍多出槽位
local function normalize_slot_bonuses()
    local j = G and G.jokers
    if not (j and j.cards) then return end
    local fixed = false
    for _, c in ipairs(j.cards) do
        if c and c.ability then
            local key = c.config and c.config.center and c.config.center.key
            local lim = tonumber(c.ability.card_limit) or 0
            if key == K('bacteria') then
                if lim ~= 1 then c.ability.card_limit = 1; fixed = true end
                if (tonumber(c.ability.extra_slots_used) or 0) ~= 0 then c.ability.extra_slots_used = 0; fixed = true end
            elseif key == K('art_joker') then
                local exn = (type(c.ability.extra) == 'table' and tonumber(c.ability.extra.negative)) or 0
                if lim ~= exn then c.ability.card_limit = exn; fixed = true end
            elseif G.GAME and G.GAME.jimbo_raid then
                -- 搜打撤里除艺术小丑外，额外槽只应来自负片牌版本身
                local base = (c.edition and tonumber(c.edition.card_limit)) or 0
                if lim ~= base then c.ability.card_limit = base; fixed = true end
            end
        end
    end
    if G.GAME and G.GAME.jimbo_raid and j.config and j.config.card_limits then
        local cl = j.config.card_limits
        if (tonumber(cl.mod) or 0) ~= 0 then cl.mod = 0; fixed = true end
    end
    if fixed then print('[jimbo_jokers] 槽位修正：额外槽已归一化') end
end

-- 卖牌/删牌后立即校正一次槽位账目
if type(Card.remove) == 'function' then
    local orig_card_remove = Card.remove
    function Card:remove(...)
        local ret = orig_card_remove(self, ...)
        if G and G.jokers then pcall(normalize_slot_bonuses) end
        return ret
    end
end

-- 细菌从商店 / 卡包 / 其他 create_card 途径生成时就自带负片
if type(create_card) == 'function' then
    local orig_create_card = create_card
    function create_card(...)
        local card = orig_create_card(...)
        if is_bacteria_card(card) then
            make_bacteria_negative(card)
            if card.set_cost then pcall(function() card:set_cost() end) end
        end
        return card
    end
end

-- 旧存档里尚未带负片的细菌读档时补上
if type(Card.load) == 'function' then
    local orig_card_load = Card.load
    function Card:load(...)
        orig_card_load(self, ...)
        if is_bacteria_card(self) then
            make_bacteria_negative(self)
            if self.set_cost then pcall(function() self:set_cost() end) end
        end
    end
end

local orig_set_cost = Card.set_cost
function Card:set_cost(...)
    orig_set_cost(self, ...)
    if is_bacteria_card(self) and self.edition and self.edition.negative and type(self.cost) == 'number' then
        local inflation = (G.GAME and G.GAME.inflation) or 0
        local base = self.base_cost or 4
        local discount = (G.GAME and G.GAME.discount_percent) or 0
        self.extra_cost = inflation
        self.cost = math.max(1, math.floor((base + inflation + 0.5) * (100 - discount) / 100))
        if self.ability and self.ability.rental then self.cost = 1 end
        if self.ability then
            self.sell_cost = math.max(1, math.floor(self.cost / 2)) + (self.ability.extra_value or 0)
        end
        if self.area and self.ability and self.ability.couponed and (self.area == G.shop_jokers or self.area == G.shop_booster) then
            self.cost = 0
        end
        self.sell_cost_label = self.facing == 'back' and '?' or self.sell_cost
    end
    if scalper_active() and type(self.cost) == 'number' and self.cost > 1 then
        self.cost = math.max(1, math.floor(self.cost * 0.75 + 1e-9))
        if self.ability then
            self.sell_cost = math.max(1, math.floor(self.cost / 2)) + (self.ability.extra_value or 0)
        end
        self.sell_cost_label = self.facing == 'back' and '?' or self.sell_cost
    end
    if is_bacteria_card(self) and self.ability then
        -- 细菌每回合自裂一张：出售价固定 $1，不吃负片/通胀/牌版加价（防刷钱）
        self.sell_cost = 1
        self.sell_cost_label = self.facing == 'back' and '?' or self.sell_cost
    end
end

if type(calculate_reroll_cost) == 'function' then
    local orig_calc_rr = calculate_reroll_cost
    function calculate_reroll_cost(...)
        orig_calc_rr(...)
        if scalper_active() and G.GAME and G.GAME.current_round then
            local rc = G.GAME.current_round.reroll_cost or 0
            if rc > 0 then
                G.GAME.current_round.reroll_cost = math.max(0, math.floor(rc * 0.75 + 1e-9))
            end
        end
    end
end

SMODS.Joker {
    key = 'scalper',
    config = {},
    loc_txt = {
        name = '黄牛小丑',
        text = {
            '商店里的小丑、消耗牌与卡包价格 {C:gold}−25%{}',
            '商店刷新费用 {C:gold}−25%{}',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 6, y = 1 },
    rarity = 1,
    cost = 4,
    blueprint_compat = false,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    add_to_deck = function(self, card, from_debuff)
        if not from_debuff then refresh_prices_soon() end
    end,
    remove_from_deck = function(self, card, from_debuff)
        if not from_debuff then refresh_prices_soon() end
    end,
}

-- ============================================================
-- 18. 野生香蕉（普通）：+250 筹码；自带永恒（食物系里唯一没有保质期）
--     熟成倒计时：3 回合后被驯服 → 野生香蕉摧毁，发一张崭新的大麦克香蕉
--     （新卡不带永恒等旧贴纸，蕉神倍率保留）
-- ============================================================
local WILD_BANANA_RIPE = 3

local function make_wild_banana_eternal(card)
    if not (card and card.ability and card.config and card.config.center) then return end
    if card.config.center.key ~= K('wild_banana') then return end
    local ab = card.ability
    local dirty = false
    -- 永恒和易腐互斥：商店随机贴上的易腐 / 租赁一律清掉
    if ab.perishable or ab.perish_tally then
        ab.perishable = nil
        ab.perish_tally = nil
    end
    if ab.rental then
        ab.rental = nil
        dirty = true
    end
    ab.eternal = true
    if dirty and card.set_cost then pcall(card.set_cost, card) end
end

local function ripen_wild_banana(card)
    if not (card and card.ability and card.config and card.config.center) then return end
    if card.config.center.key ~= K('wild_banana') then return end
    if card.ability.jk_ripening then return end
    if not (G and G.P_CENTERS and G.P_CENTERS['j_gros_michel'] and G.jokers) then return end
    card.ability.jk_ripening = true
    local bonus = tonumber(card.ability.jk_banana_mult) or 0
    local edition = card.edition and card.edition.type or nil
    -- 野生香蕉被驯服：旧牌不再提供蕉神加成，直接摧毁（不算出售）
    card.ability.jk_banana_mult = nil
    local ok_d = pcall(function() card:start_dissolve() end)
    if not ok_d then pcall(function() card:remove() end) end
    -- 等旧牌消散、槽位空出后，发一张全新的大麦克香蕉（不带旧贴纸）
    G.E_MANAGER:add_event(Event({
        trigger = 'after',
        delay = 1.15,
        blockable = false,
        func = function()
            if not (G and G.jokers and G.jokers.cards) then return true end
            local ok, newc = pcall(add_joker, 'j_gros_michel', edition)
            if ok and newc then
                if bonus > 0 and newc.ability then newc.ability.jk_banana_mult = bonus end
                if newc.set_cost then pcall(newc.set_cost, newc) end
                pcall(card_eval_status_text, newc, 'extra', nil, nil, nil, { message = '驯服', colour = G.C.GREEN })
                print('[jimbo_jokers] 野生香蕉被驯服 → 大麦克香蕉')
            end
            return true
        end,
    }))
end

SMODS.Joker {
    key = 'wild_banana',
    config = { extra = { chips = 250, left = WILD_BANANA_RIPE } },
    loc_txt = {
        name = '野生香蕉',
        text = {
            '{C:chips}+250{} 筹码',
            '自带永恒：不能出售或被摧毁',
            '{C:attention}#1#{} 回合后熟成：驯服成一张崭新的大麦克香蕉',
        },
    },
    loc_vars = function(self, info_queue, card)
        local n = (card and card.ability and card.ability.extra and tonumber(card.ability.extra.left)) or WILD_BANANA_RIPE
        return { vars = { math.max(0, n) } }
    end,
    atlas = 'jk_atlas',
    pos = { x = 7, y = 1 },
    rarity = 1,
    cost = 5,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    add_to_deck = function(self, card, from_debuff)
        if not from_debuff then make_wild_banana_eternal(card) end
    end,
    calculate = function(self, card, context)
        if context.joker_main then
            local chips = card.ability.extra.chips
            local bonus = card.ability.jk_banana_mult or 0
            if bonus > 0 then
                return {
                    chip_mod = chips,
                    mult_mod = bonus,
                    message = '+' .. chips .. ' 筹码 · +' .. bonus .. ' 倍率',
                }
            end
            return {
                message = localize { type = 'variable', key = 'a_chips', vars = { chips } },
                chip_mod = chips,
            }
        end
        if context.end_of_round and not context.individual and not context.repetition and not context.blueprint and not context.game_over then
            local center = card.config and card.config.center
            if not (center and center.key == K('wild_banana')) then return end
            local ex = card.ability and card.ability.extra
            if not ex or card.ability.jk_ripening then return end
            local left = (tonumber(ex.left) or WILD_BANANA_RIPE) - 1
            ex.left = left
            print('[jimbo_jokers] 野生香蕉熟成倒计时 → ' .. tostring(left))
            if left > 0 then
                return { message = '熟成倒计时 ' .. left, colour = G.C.GREEN }
            end
            local c = card
            G.E_MANAGER:add_event(Event({
                trigger = 'after',
                delay = 0.6,
                blockable = false,
                func = function()
                    ripen_wild_banana(c)
                    return true
                end,
            }))
            return { message = '驯服！', colour = G.C.GREEN }
        end
    end,
}

-- ============================================================
-- 19. 变脸小丑（罕见）：每次选中盲注，随机变成一种小丑的效果
-- ============================================================
local FACE_EXCLUDE = {
    ['j_blueprint'] = true,
    ['j_brainstorm'] = true,
    ['j_chaos'] = true,
    ['j_credit_card'] = true,
    ['j_drunkard'] = true,
    ['j_troubadour'] = true,
    ['j_merry_andy'] = true,
    ['j_ceremonial'] = true,
    ['j_madness'] = true,
    [K('face_changer')] = true,
    [K('undead_mac')] = true,
    [K('checkers')] = true,
    [K('overclock_joker')] = true,
    [K('satoshi')] = true,
    [K('scalper')] = true,
    [K('swing_trader')] = true,
    [K('multi_finger')] = true,
    [K('slot_machine')] = true,
    [K('art_joker')] = true,
    [K('wolong_fengchu')] = true,
    [K('ouroboros')] = true,
    [K('evil_joker')] = true,
    [K('magic_box')] = true,
    [K('parmesan')] = true,
}

local function joker_center_name(key)
    if not (key and G.P_CENTERS and G.P_CENTERS[key]) then return nil end
    local ok, nm = pcall(localize, { type = 'name_text', key = key, set = 'Joker' })
    if ok and type(nm) == 'string' and nm ~= '' then return nm end
    return G.P_CENTERS[key].name
end

local function pick_face_target(card)
    local cur = card and card.ability and card.ability.jk_face_key
    local pool, alt = {}, {}
    for k, v in pairs(G.P_CENTERS) do
        if type(k) == 'string' and v.set == 'Joker' and v.name and not FACE_EXCLUDE[k] then
            alt[#alt + 1] = k
            if k ~= cur then pool[#pool + 1] = k end
        end
    end
    if #pool == 0 then pool = alt end
    if #pool == 0 then return nil end
    table.sort(pool)
    return pool[math.random(#pool)]
end

local function make_face_ability(center)
    if not center then return nil end
    local c = center.config or {}
    local ab = {
        name = center.name,
        effect = center.effect,
        set = center.set,
        mult = c.mult or 0,
        h_mult = c.h_mult or 0,
        h_x_mult = c.h_x_mult or 0,
        h_dollars = c.h_dollars or 0,
        p_dollars = c.p_dollars or 0,
        t_mult = c.t_mult or 0,
        t_chips = c.t_chips or 0,
        x_mult = c.Xmult or 1,
        h_size = c.h_size or 0,
        d_size = c.d_size or 0,
        extra = copy_table(c.extra) or nil,
        extra_value = 0,
        type = c.type or '',
        order = center.order or nil,
        perma_bonus = 0,
        bonus = c.bonus or 0,
        hands_played_at_create = (G.GAME and G.GAME.hands_played) or 0,
    }
    if ab.name == 'Invisible Joker' then ab.invis_rounds = 0 end
    if ab.name == 'Caino' then ab.caino_xmult = 1 end
    if ab.name == 'Yorick' then ab.yorick_discards = (ab.extra and ab.extra.discards) or 0 end
    if ab.name == 'Loyalty Card' then
        ab.burnt_hand = 0
        ab.loyalty_remaining = (ab.extra and ab.extra.every) or 0
    end
    if ab.name == 'To Do List' then
        local pool = {}
        for k, v in pairs((G.GAME and G.GAME.hands) or {}) do
            if v.visible then pool[#pool + 1] = k end
        end
        table.sort(pool)
        ab.to_do_poker_hand = (#pool > 0 and pool[math.random(#pool)]) or 'High Card'
    end
    return ab
end

local function face_delegate(card, key, context)
    local target = key and G.P_CENTERS and G.P_CENTERS[key]
    if not target then return nil end
    local old_center = card.config.center
    local old_key = card.config.center_key
    card.config.center = target
    card.config.center_key = key
    local ok, ret, post = pcall(Card.calculate_joker, card, context)
    card.config.center = old_center
    card.config.center_key = old_key
    if not ok then
        local st = G.GAME and G.GAME.jimbo_jk
        if st then
            st.face_err = st.face_err or {}
            if not st.face_err[key] then
                st.face_err[key] = true
                print('[jimbo_jokers] 变脸失败 ' .. tostring(key) .. ': ' .. tostring(ret))
            end
        else
            print('[jimbo_jokers] 变脸失败 ' .. tostring(key) .. ': ' .. tostring(ret))
        end
        return nil
    end
    if type(ret) == 'table' then ret.card = ret.card or card end
    return ret, post
end

SMODS.Joker {
    key = 'face_changer',
    config = {},
    loc_txt = {
        name = '变脸小丑',
        text = {
            '每次选中盲注，随机变成一种小丑的效果',
            '本回合：{C:attention}#1#{}',
        },
    },
    loc_vars = function(self, info_queue, card)
        local key = card and card.ability and card.ability.jk_face_key
        return { vars = { joker_center_name(key) or '尚未变脸' } }
    end,
    atlas = 'jk_atlas',
    pos = { x = 8, y = 1 },
    rarity = 2,
    cost = 5,
    blueprint_compat = false,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.setting_blind and not context.blueprint then
            local key = pick_face_target(card)
            if not key then return end
            local ab = make_face_ability(G.P_CENTERS[key])
            if not ab then return end
            ab.jk_face_key = key
            card.ability = ab
            local ret, post = face_delegate(card, key, context)
            local nm = joker_center_name(key) or key
            if type(ret) ~= 'table' then ret = {} end
            ret.card = card
            ret.message = '变脸：' .. nm
            ret.colour = G.C.PURPLE
            pcall(function() card:juice_up(0.3, 0.2) end)
            return ret, post
        end
        local key = card.ability and card.ability.jk_face_key
        if key then
            return face_delegate(card, key, context)
        end
    end,
}

-- ============================================================
-- 20. 细菌（普通）：自带负片，+5 筹码，每次选中盲注增加一张负片版自己
-- ============================================================
SMODS.Joker {
    key = 'bacteria',
    config = { extra = { chips = 5 } },
    loc_txt = {
        name = '细菌',
        text = {
            '{C:chips}+5{} 筹码',
            '自带{C:dark_edition}负片{}',
            '每次选中盲注，增加一张自己',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 9, y = 1 },
    rarity = 1,
    cost = 4,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    add_to_deck = function(self, card, from_debuff)
        if not from_debuff then make_bacteria_negative(card) end
    end,
    calculate = function(self, card, context)
        if context.joker_main then
            local chips = card.ability.extra.chips
            return {
                message = localize { type = 'variable', key = 'a_chips', vars = { chips } },
                chip_mod = chips,
            }
        end
        if context.setting_blind and not context.blueprint then
            if not (G and G.GAME) then return end
            local st = G.GAME.jimbo_jk
            if not st then st = {}; G.GAME.jimbo_jk = st end
            if not st.bac_done then
                st.bac_done = true
                local ok, newc = pcall(add_joker, K('bacteria'))
                if ok and newc then
                    print('[jimbo_jokers] 细菌分裂：' .. tostring(#G.jokers.cards) .. ' 张')
                    return { message = '分裂', colour = G.C.GREEN }
                end
            end
        end
    end,
}

-- ============================================================
-- 21. 多指（罕见）：可打出任意张牌，超过 5 张时牌型视为高牌
-- ============================================================
SMODS.Joker {
    key = 'multi_finger',
    config = {},
    loc_txt = {
        name = '多指',
        text = {
            '可打出任意张牌',
            '打出超过 5 张时，牌型视为{C:attention}高牌{}',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 0, y = 2 },
    rarity = 2,
    cost = 5,
    blueprint_compat = false,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    add_to_deck = function(self, card, from_debuff)
        if not from_debuff then schedule_hand_limit_refresh() end
    end,
    remove_from_deck = function(self, card, from_debuff)
        if not from_debuff then schedule_hand_limit_refresh() end
    end,
}

-- ============================================================
-- 22. 老虎机（罕见）：可丢弃任意张牌
-- ============================================================
SMODS.Joker {
    key = 'slot_machine',
    config = {},
    loc_txt = {
        name = '老虎机',
        text = {
            '可丢弃任意张牌',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 1, y = 2 },
    rarity = 2,
    cost = 5,
    blueprint_compat = false,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    add_to_deck = function(self, card, from_debuff)
        if not from_debuff then schedule_hand_limit_refresh() end
    end,
    remove_from_deck = function(self, card, from_debuff)
        if not from_debuff then schedule_hand_limit_refresh() end
    end,
}

-- ============================================================
-- 23. 艺术小丑（罕见）：每次击败 Boss 盲注后随机叠一层牌版
-- ============================================================
local ART_ORDER = { 'foil', 'holo', 'polychrome', 'negative' }
local ART_NAME = { foil = '闪箔', holo = '全息', polychrome = '多彩', negative = '负片' }
local ART_WEIGHT = { foil = 45, holo = 30, polychrome = 20, negative = 5 }
local ART_KEY = K('art_joker')

local function art_pick_edition()
    local total = 0
    for _, k in ipairs(ART_ORDER) do total = total + (ART_WEIGHT[k] or 0) end
    local r = math.random() * total
    for _, k in ipairs(ART_ORDER) do
        r = r - (ART_WEIGHT[k] or 0)
        if r <= 0 then return k end
    end
    return ART_ORDER[1]
end

local function is_art_card(card)
    local k = card and card.config and card.config.center and card.config.center.key
    return k == ART_KEY
end

local function art_extra(card)
    local ex = { foil = 0, holo = 0, polychrome = 0, negative = 0 }
    if card and card.ability and type(card.ability.extra) == 'table' then
        local src = card.ability.extra
        for _, k in ipairs(ART_ORDER) do
            ex[k] = tonumber(src[k]) or 0
        end
    end
    return ex
end

local function art_visual_edition(ex)
    if ex.polychrome > 0 then return 'polychrome' end
    if ex.holo > 0 then return 'holo' end
    if ex.foil > 0 then return 'foil' end
    if ex.negative > 0 then return 'negative' end
    return nil
end

local function art_apply_state(card)
    if not (card and card.ability) then return end
    local ex = art_extra(card)
    local vis = art_visual_edition(ex)
    local cur = card.edition and card.edition.type or nil
    if vis ~= cur then
        local ed = vis and { [vis] = true } or nil
        pcall(function() card:set_edition(ed, true, true) end)
    end
    -- 负片层数直接决定额外小丑槽，不受当前展示牌版影响
    if card.ability then card.ability.card_limit = ex.negative end
end

SMODS.Joker {
    key = 'art_joker',
    config = { extra = { foil = 0, holo = 0, polychrome = 0, negative = 0 } },
    loc_txt = {
        name = '艺术小丑',
        text = {
            '每次击败 Boss 盲注，随机叠一层牌版',
            '层数：闪箔 #1# · 全息 #2# · 多彩 #3# · 负片 #4#',
            '闪箔每层 {C:chips}+50 筹码{}，全息每层 {C:mult}+10 倍率{}',
            '多彩每层 {X:mult,C:white}×1.5{}，负片每层 {C:dark_edition}+1 小丑槽{}',
        },
    },
    loc_vars = function(self, info_queue, card)
        local ex = art_extra(card)
        return { vars = { ex.foil, ex.holo, ex.polychrome, ex.negative } }
    end,
    atlas = 'jk_atlas',
    pos = { x = 2, y = 2 },
    rarity = 2,
    cost = 6,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    add_to_deck = function(self, card, from_debuff)
        if not from_debuff then pcall(art_apply_state, card) end
    end,
    calculate = function(self, card, context)
        if context.end_of_round and not context.individual and not context.repetition and not context.blueprint
            and not context.game_over and G.GAME and G.GAME.blind and G.GAME.blind.boss then
            local pick = art_pick_edition()
            if card.ability then
                if type(card.ability.extra) ~= 'table' then card.ability.extra = {} end
                local ex = card.ability.extra
                ex[pick] = (tonumber(ex[pick]) or 0) + 1
            end
            art_apply_state(card)
            pcall(function() card:juice_up(0.3, 0.2) end)
            return {
                message = '艺术：+1 ' .. (ART_NAME[pick] or pick),
                colour = G.C.PURPLE,
            }
        end
        if context.joker_main then
            local ex = art_extra(card)
            if ex.foil <= 0 and ex.holo <= 0 and ex.polychrome <= 0 then return end
            local ret = {}
            local parts = {}
            if ex.foil > 0 then
                local chips = ex.foil * 50
                ret.chip_mod = chips
                parts[#parts + 1] = '+' .. chips .. '筹码'
            end
            if ex.holo > 0 then
                local mult = ex.holo * 10
                ret.mult_mod = mult
                parts[#parts + 1] = '+' .. mult .. '倍率'
            end
            if ex.polychrome > 0 then
                local x = 1.5 ^ ex.polychrome
                ret.Xmult_mod = x
                parts[#parts + 1] = '×' .. string.format('%.4g', x)
            end
            if next(ret) then
                ret.message = table.concat(parts, ' ')
                ret.colour = G.C.PURPLE
                return ret
            end
        end
    end,
}

function M.art_snapshot(card)
    if not is_art_card(card) then return nil end
    local ex = art_extra(card)
    return { foil = ex.foil, holo = ex.holo, polychrome = ex.polychrome, negative = ex.negative }
end

function M.restore_art(card, layers)
    if not (is_art_card(card) and card.ability) then return end
    if type(card.ability.extra) ~= 'table' then card.ability.extra = {} end
    local src = type(layers) == 'table' and layers or {}
    for _, k in ipairs(ART_ORDER) do
        card.ability.extra[k] = tonumber(src[k]) or 0
    end
    pcall(art_apply_state, card)
end

-- 艺术小丑的多层牌版全部由自定义结算处理；展示用的原生 edition 不重复计分
if type(Card.calculate_edition) == 'function' then
    local prev_calculate_edition = Card.calculate_edition
    function Card:calculate_edition(context, ...)
        if is_art_card(self) then return nil end
        return prev_calculate_edition(self, context, ...)
    end
end

-- ============================================================
-- 24. 卧龙凤雏（稀有）：每次选中盲注，有空位时给一张随机罕见小丑
-- ============================================================
local function pick_random_rare_joker()
    local pool = {}
    for k, v in pairs(G.P_CENTERS or {}) do
        if type(k) == 'string' and v and v.set == 'Joker' and v.rarity == 2
            and v.unlocked ~= false and not v.omit and k ~= K('wolong_fengchu') then
            pool[#pool + 1] = k
        end
    end
    if #pool == 0 then return nil end
    table.sort(pool)
    return pool[math.random(#pool)]
end

SMODS.Joker {
    key = 'wolong_fengchu',
    config = {},
    loc_txt = {
        name = '卧龙凤雏',
        text = {
            '每次选中盲注，若小丑槽有空位',
            '随机获得一张{C:uncommon}罕见{}小丑',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 3, y = 2 },
    rarity = 3,
    cost = 8,
    blueprint_compat = false,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.setting_blind and not context.blueprint then
            if not has_free_joker_slot() then
                return { message = '小丑槽已满', colour = G.C.RED }
            end
            local key = pick_random_rare_joker()
            if not key then return end
            local ok, newc = pcall(add_joker, key)
            if ok and newc then
                local nm = joker_center_name(key) or key
                pcall(function() if newc.juice_up then newc:juice_up(0.3, 0.2) end end)
                return { message = '赠：' .. nm, colour = G.C.PURPLE }
            end
        end
    end,
}

-- ============================================================
-- 25. 衔尾蛇（罕见）：本手所有小丑计分效果共触发 3 遍，随后自毁
-- ============================================================
SMODS.Joker {
    key = 'ouroboros',
    config = {},
    loc_txt = {
        name = '衔尾蛇',
        text = {
            '出牌后，本手所有小丑的计分效果',
            '连续触发 {X:mult,C:white}3 遍{}（正常 1 遍 + 额外 2 遍）',
            '随后自毁',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 4, y = 2 },
    rarity = 2,
    cost = 6,
    blueprint_compat = false,
    eternal_compat = false,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.before and not context.blueprint then
            local st = jk_state()
            if st then st.ouro_hand = true end
            return { message = '衔尾蛇', colour = G.C.PURPLE }
        end
        if context.joker_main then
            return { message = '三倍触发', colour = G.C.PURPLE }
        end
        if context.after and not context.blueprint and context.cardarea == G.jokers then
            local st = jk_state()
            if st then st.ouro_hand = nil end
            destroy_joker_soon(card)
            return { message = '用尽', colour = G.C.RED }
        end
    end,
}

-- ============================================================
-- 26. 恶灵小丑（罕见）：×3 倍率，每次出牌后永久废掉一张剩余手牌
-- ============================================================
local function mark_evil_dead(card)
    if not (card and card.ability) then return end
    card.ability.jk_evil_dead = true
    if type(card.set_debuff) == 'function' then
        pcall(function() card:set_debuff(true) end)
    else
        card.debuff = true
    end
end

SMODS.Joker {
    key = 'evil_joker',
    config = { extra = { Xmult = 3 } },
    loc_txt = {
        name = '恶灵小丑',
        text = {
            '{X:mult,C:white}X3{} 倍率',
            '每次出牌后，随机使剩余手牌中',
            '一张牌{C:attention}永久失效{}（整局不恢复）',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 5, y = 2 },
    rarity = 2,
    cost = 6,
    blueprint_compat = true,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.joker_main then
            local x = (card.ability.extra and card.ability.extra.Xmult) or 3
            return {
                message = localize { type = 'variable', key = 'a_xmult', vars = { x } },
                Xmult_mod = x,
            }
        end
        if context.after and not context.blueprint and context.cardarea == G.jokers then
            local pool = {}
            for _, c in ipairs((G.hand and G.hand.cards) or {}) do
                if not (c.ability and c.ability.jk_evil_dead) then
                    pool[#pool + 1] = c
                end
            end
            if #pool > 0 then
                local pick = pool[math.random(#pool)]
                mark_evil_dead(pick)
                pcall(function() pick:juice_up(0.3, 0.3) end)
                return { message = '手牌失效', colour = G.C.RED }
            end
        end
    end,
}

-- ============================================================
-- 27. 魔盒（稀有）：选盲注时 1/2 得随机幻灵牌，1/2 得一项 Boss 限制
-- ============================================================
local function get_spectral_pool()
    local pool = {}
    for k, v in pairs(G.P_CENTERS or {}) do
        if type(k) == 'string' and v and v.set == 'Spectral'
            and v.unlocked ~= false and not v.omit and k ~= 'c_soul' then
            pool[#pool + 1] = k
        end
    end
    table.sort(pool)
    return pool
end

local function give_random_spectral()
    if not (G and G.consumeables and G.consumeables.cards) then return nil end
    local cfg = G.consumeables.config or {}
    local limit = cfg.card_limit or 2
    if cfg.card_limits and type(cfg.card_limits.total_slots) == 'number' then
        limit = cfg.card_limits.total_slots
    end
    if #G.consumeables.cards >= limit then return nil end
    local pool = get_spectral_pool()
    if #pool == 0 then return nil end
    local key = pool[math.random(#pool)]
    local made = nil
    local ok = pcall(function()
        local c = create_card('Spectral', G.consumeables, nil, nil, true, nil, key)
        if c then
            G.consumeables:emplace(c)
            c:add_to_deck()
            made = c
        end
    end)
    if ok and made then
        local okn, nm = pcall(localize, { type = 'name_text', key = key, set = 'Spectral' })
        return tostring(okn and nm or '幻灵牌')
    end
    return nil
end

local MAGIC_RESTRICTS = {
    { kind = 'suit', suit = 'Spades', suit_char = 'S', label = '黑桃失效' },
    { kind = 'suit', suit = 'Hearts', suit_char = 'H', label = '红桃失效' },
    { kind = 'suit', suit = 'Clubs', suit_char = 'C', label = '梅花失效' },
    { kind = 'suit', suit = 'Diamonds', suit_char = 'D', label = '方片失效' },
    { kind = 'face', label = '人头牌失效' },
    { kind = 'needle', label = '本盲注只能出 1 次牌' },
    { kind = 'water', label = '本盲注无法弃牌' },
    { kind = 'tooth', label = '每打出一张牌 −$1' },
    { kind = 'psychic', label = '每次必须打出 5 张牌' },
}

-- 判断一张牌是否命中魔盒的“花色 / 人头牌失效”限制
local function magic_restrict_hits(r, card)
    if not r or not card or not card.playing_card then return false end
    if r.kind == 'suit' then
        local ok, v = pcall(function() return card:is_suit(r.suit, true) end)
        if ok and v then return true end
        local s = card.base and card.base.suit
        return s == r.suit_char or s == r.suit
    elseif r.kind == 'face' then
        local ok, v = pcall(function() return card:is_face(true) end)
        if ok and v then return true end
        local val = card.base and card.base.value
        return val == 'Jack' or val == 'Queen' or val == 'King'
    end
    return false
end

-- 魔盒在 setting_blind 里才抽限制；但 Blind:set_blind 已经先跑过一轮 debuff 了，
-- 所以抽完/清掉限制后要手动对整副牌重算一次，否则手牌不会显示失效也不会生效。
local function refresh_magic_restrict_debuffs()
    if not (G and G.GAME and G.playing_cards) then return end
    local b = G.GAME.blind
    if not (b and type(b.debuff_card) == 'function') then return end
    for _, v in ipairs(G.playing_cards) do
        if type(v) == 'table' and type(v.set_debuff) == 'function' then
            pcall(function() b:debuff_card(v) end)
        end
    end
end

SMODS.Joker {
    key = 'magic_box',
    config = {},
    loc_txt = {
        name = '魔盒',
        text = {
            '每次选中盲注：1/2 概率获得一张随机幻灵牌',
            '1/2 概率让本盲注获得一项 {C:attention}Boss 限制{}',
            '本盲注限制：#1#',
        },
    },
    loc_vars = function(self, info_queue, card)
        local r = active_magic_restrict()
        return { vars = { (r and r.label) or '无' } }
    end,
    atlas = 'jk_atlas',
    pos = { x = 6, y = 2 },
    rarity = 3,
    cost = 8,
    blueprint_compat = false,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.setting_blind and not context.blueprint then
            local st = jk_state()
            local b = G and G.GAME and G.GAME.blind
            if st then
                st.magic_restrict = nil
                st.magic_tooth_hand = nil
            end
            if b then b.jbjk_restrict = nil end
            if math.random() < 0.5 then
                -- 选盲注阶段商店未开，补充包发不出去，按约定直接换成一张随机幻灵牌
                refresh_magic_restrict_debuffs()
                local nm = give_random_spectral()
                if nm then
                    return { message = '魔盒：' .. nm, colour = G.C.PURPLE }
                end
                return { message = '魔盒：消耗槽已满', colour = G.C.RED }
            end
            local pick = MAGIC_RESTRICTS[math.random(#MAGIC_RESTRICTS)]
            local r = {
                kind = pick.kind,
                suit = pick.suit,
                suit_char = pick.suit_char,
                label = pick.label,
                round = G.GAME.round,
                ante = G.GAME.round_resets and G.GAME.round_resets.ante,
            }
            if b then b.jbjk_restrict = r end
            if st then st.magic_restrict = r end
            if r.kind == 'needle' and G.GAME.current_round then
                G.GAME.current_round.hands_left = 1
            elseif r.kind == 'water' and G.GAME.current_round then
                G.GAME.current_round.discards_left = 0
            end
            refresh_magic_restrict_debuffs()
            return { message = '魔盒：' .. r.label, colour = G.C.RED }
        end
        if context.before and not context.blueprint then
            local r = active_magic_restrict()
            if r and r.kind == 'tooth' then
                local st = jk_state()
                local token = G and G.GAME and G.GAME.hands_played
                if token == nil then token = 0 end
                if st and st.magic_tooth_hand ~= token then
                    st.magic_tooth_hand = token
                    local hand = context.full_hand or (G.play and G.play.cards) or {}
                    local n = #hand
                    if n > 0 then
                        local loss = math.min(n, math.max(0, math.floor(G.GAME.dollars or 0)))
                        if loss > 0 then
                            if type(ease_dollars) == 'function' then
                                pcall(ease_dollars, -loss)
                            else
                                G.GAME.dollars = math.max(0, (G.GAME.dollars or 0) - loss)
                            end
                            return { message = '牙：−$' .. loss, colour = G.C.MONEY }
                        end
                    end
                end
            end
        end
    end,
}

-- ============================================================
-- 28. 帕玛森干酪（普通）：每次出牌 +$10、+$9、+$8……降到 0 后消失
-- ============================================================
SMODS.Joker {
    key = 'parmesan',
    config = { extra = { dollars = 10 } },
    loc_txt = {
        name = '帕玛森干酪',
        text = {
            '每次出牌获得 {C:gold}$#1#{}',
            '每次出牌后该金额 {C:gold}−$1{}',
            '降到 $0 后消失',
        },
    },
    loc_vars = function(self, info_queue, card)
        local d = 0
        if card and card.ability and type(card.ability.extra) == 'table' then
            d = tonumber(card.ability.extra.dollars) or 0
        end
        return { vars = { d } }
    end,
    atlas = 'jk_atlas',
    pos = { x = 7, y = 2 },
    rarity = 1,
    cost = 4,
    blueprint_compat = true,
    eternal_compat = false,
    discovered = true,
    unlocked = true,
    add_to_deck = function(self, card, from_debuff)
        if card.ability then
            if type(card.ability.extra) ~= 'table' then card.ability.extra = {} end
            card.ability.extra.dollars = tonumber(card.ability.extra.dollars) or 10
        end
    end,
    calculate = function(self, card, context)
        if context.joker_main then
            local d = tonumber(card.ability and card.ability.extra and card.ability.extra.dollars) or 0
            if d <= 0 then return end
            return {
                dollars = d,
                message = '$' .. d,
                colour = G.C.MONEY,
            }
        end
        if context.after and not context.blueprint and context.cardarea == G.jokers then
            local d = tonumber(card.ability and card.ability.extra and card.ability.extra.dollars) or 0
            if d <= 0 then return end
            d = d - 1
            card.ability.extra.dollars = d
            if d <= 0 then
                destroy_joker_soon(card)
                return { message = '吃完了', colour = G.C.RED }
            end
            return { message = '剩 $' .. d, colour = G.C.MONEY }
        end
    end,
}

-- ============================================================
-- 29. 保险合同（罕见）：搜打撤专属 —— 行动失败时按未落袋带入价值赔付（牌版提高保额），失败必定掉落
-- ============================================================
SMODS.Joker {
    key = 'contract',
    config = {},
    loc_txt = {
        name = '保险合同',
        text = {
            '行动失败时，按未落袋带入价值赔 {C:gold}30%{}，多张叠加不封顶',
            '牌版加成：闪箔 40% · 全息 50% · 多彩 60% · 负片 50%',
            '行动失败必定掉落',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 8, y = 2 },
    rarity = 2,
    cost = 5,
    blueprint_compat = false,
    eternal_compat = false,
    discovered = true,
    unlocked = true,
    in_pool = function(self, args) return false end,
}

-- ============================================================
-- 30. 沙漏（罕见）：结算到它时，交换当前的筹码与倍率
--   交换本身不改乘积，只有排在它右侧的小丑会吃到交换后的数字
--   （真正的交换逻辑在下方 Card:calculate_joker 包装里）
-- ============================================================
SMODS.Joker {
    key = 'hourglass',
    config = {},
    loc_txt = {
        name = '沙漏',
        text = {
            '结算到这张牌时，交换当前',
            '{C:chips}筹码{}与{C:mult}倍率{}的数字',
            '排在右侧的小丑按交换后的数字继续结算',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 9, y = 2 },
    rarity = 2,
    cost = 5,
    blueprint_compat = false,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.joker_main and not context.blueprint then
            return { message = '筹码与倍率互换', colour = G.C.PURPLE }
        end
    end,
}

-- ============================================================
-- 31. 二律背反（罕见）：计分的打出牌同时视为在手牌中
--   · 计分时：钢铁等牌的 h_mult/h_x_mult、手牌类小丑（男爵/射月/保留停车…）、
--     红封 / 哑剧的手牌侧重触发都按在手牌中结算
--   · 回合结束时：本回合计过分的打出牌同样结算黄金牌 / 蓝封 / 红封 / 哑剧
--   （记录只放内存，不写进 G.GAME，避免存档序列化卡牌引用）
-- ============================================================
local duality_played = {}

local function duality_reset()
    for i = #duality_played, 1, -1 do duality_played[i] = nil end
end

local function duality_remember(c)
    if not c then return end
    for i = 1, #duality_played do
        if duality_played[i] == c then return end
    end
    duality_played[#duality_played + 1] = c
end

-- 计分阶段：把一张计分打出牌按"在手牌中"跑一遍，汇总成出牌区循环认识的数值
local function duality_hand_effects(card, ctx)
    local oc = ctx.other_card
    if not (oc and oc.ability) then return end
    duality_remember(oc)

    local hctx = {
        cardarea = G.hand,
        other_card = oc,
        individual = true,
        full_hand = ctx.full_hand,
        scoring_hand = ctx.scoring_hand,
        scoring_name = ctx.scoring_name,
        poker_hands = ctx.poker_hands,
    }
    -- 内层是"牌在手牌里"的结算，不该被衔尾蛇再翻 3 倍（二律背反自己的返回由外层翻）
    local st = jk_state()
    local saved_ouro = st and st.ouro_hand or nil
    if saved_ouro then st.ouro_hand = nil end

    local ok, own = pcall(eval_card, oc, {
        cardarea = G.hand,
        -- 手牌侧计分标记：原版手牌计分循环（SMODS.score_card）会在 eval_card 前把 main_scoring 置 true，
        -- 钢铁等「在手牌中生效」的牌面效果（ability.h_x_mult 等）只有带这个标记才会被算出来
        main_scoring = true,
        full_hand = ctx.full_hand,
        scoring_hand = ctx.scoring_hand,
        scoring_name = ctx.scoring_name,
        poker_hands = ctx.poker_hands,
    })
    local effects = { (ok and own) or {} }
    local jokers = (G.jokers and G.jokers.cards) or {}
    for k = 1, #jokers do
        local j = jokers[k]
        if j ~= card then
            local okj, eval = pcall(function() return j:calculate_joker(hctx) end)
            if okj and eval then effects[#effects + 1] = eval end
        end
    end

    local reps, add_mult, x_prod, dollars = 1, 0, 1, 0
    -- 原版手牌循环：这张牌没有任何手牌效果时，哑剧 / 红封不重触发
    if next(effects[1]) or #effects > 1 then
        local okseal, seal_ev = pcall(eval_card, oc, {
            repetition_only = true, repetition = true, cardarea = G.hand,
            full_hand = ctx.full_hand, scoring_hand = ctx.scoring_hand,
            scoring_name = ctx.scoring_name, poker_hands = ctx.poker_hands,
        })
        if okseal and seal_ev and seal_ev.seals and (seal_ev.seals.repetitions or 0) > 0 then
            reps = reps + seal_ev.seals.repetitions
        end
        for k = 1, #jokers do
            local j = jokers[k]
            if j ~= card then
                local okr, ev = pcall(eval_card, j, {
                    cardarea = G.hand, other_card = oc, repetition = true,
                    card_effects = effects,
                    full_hand = ctx.full_hand, scoring_hand = ctx.scoring_hand,
                    scoring_name = ctx.scoring_name, poker_hands = ctx.poker_hands,
                })
                if okr and ev and ev.jokers and (ev.jokers.repetitions or 0) > 0 then
                    reps = reps + ev.jokers.repetitions
                end
            end
        end
        -- eval_card 的结果是嵌套的（playing_card / enhancement / edition / seals），小丑 eval 则是平铺的，
        -- 两边都要读；同一张表里加了 mult 又乘 x_mult 的按同一轮累计
        for ii = 1, #effects do
            local e = effects[ii]
            if type(e) == 'table' then
                local tabs = { e, e.playing_card, e.enhancement, e.edition, e.seals, e.jokers, e.individual }
                for ti = 1, #tabs do
                    local t = tabs[ti]
                    if type(t) == 'table' then
                        if type(t.h_mult) == 'number' then add_mult = add_mult + t.h_mult end
                        if type(t.mult) == 'number' then add_mult = add_mult + t.mult end
                        if type(t.mult_mod) == 'number' then add_mult = add_mult + t.mult_mod end
                        for _, k in ipairs({ 'x_mult', 'Xmult', 'xmult', 'x_mult_mod', 'Xmult_mod' }) do
                            if type(t[k]) == 'number' then x_prod = x_prod * t[k] end
                        end
                        if type(t.dollars) == 'number' then dollars = dollars + t.dollars end
                        if type(t.p_dollars) == 'number' then dollars = dollars + t.p_dollars end
                        if type(t.h_dollars) == 'number' then dollars = dollars + t.h_dollars end
                    end
                end
            end
        end
    end

    if saved_ouro and st then st.ouro_hand = saved_ouro end

    if add_mult == 0 and x_prod <= 1 and dollars == 0 then return end
    -- 按原版"每轮先加 h_mult 再乘 x_mult"的顺序折算 reps 轮（单一效果表同一轮里先加后乘）
    if reps > 1 then
        if add_mult > 0 and x_prod > 1 then
            local inv, s, t = 1 / x_prod, 0, 1
            for _ = 1, reps do
                s = s + t
                t = t * inv
            end
            add_mult = add_mult * s
        else
            add_mult = add_mult * reps
        end
        if x_prod > 1 then x_prod = x_prod ^ reps end
        dollars = dollars * reps
    end

    local ret = { card = card }
    if add_mult > 0 then ret.mult = add_mult end
    if x_prod > 1 then ret.x_mult = x_prod end
    if dollars > 0 then ret.dollars = dollars end
    return ret
end

-- 回合结束：本回合计过分的打出牌按原版手牌结算流程补算一遍
local function duality_settle_end_of_round(card)
    if #duality_played == 0 then return end
    local deck, hand = {}, {}
    if G.playing_cards then
        for _, c in ipairs(G.playing_cards) do deck[c] = true end
    end
    if G.hand and G.hand.cards then
        for _, c in ipairs(G.hand.cards) do hand[c] = true end
    end
    local jokers = (G.jokers and G.jokers.cards) or {}
    local earned = 0
    for i = 1, #duality_played do
        local c = duality_played[i]
        if c and deck[c] and not hand[c] and c.ability
            and type(c.get_end_of_round_effect) == 'function' then
            local reps, ri = 1, 1
            while ri <= reps do
                local ok, own = pcall(c.get_end_of_round_effect, c)
                local effects = { (ok and own) or {} }
                for k = 1, #jokers do
                    local j = jokers[k]
                    if j ~= card then
                        local okj, eval = pcall(function()
                            return j:calculate_joker({ cardarea = G.hand, other_card = c, individual = true, end_of_round = true })
                        end)
                        if okj and eval then effects[#effects + 1] = eval end
                    end
                end
                if ri == 1 and (next(effects[1]) or #effects > 1) then
                    -- 红封（手牌侧）
                    local okseal, seal_ev = pcall(eval_card, c, {
                        end_of_round = true, cardarea = G.hand, repetition = true, repetition_only = true,
                    })
                    if okseal and seal_ev and seal_ev.seals and (seal_ev.seals.repetitions or 0) > 0 then
                        reps = reps + seal_ev.seals.repetitions
                    end
                    -- 哑剧等（手牌侧重触发）
                    for k = 1, #jokers do
                        local j = jokers[k]
                        if j ~= card then
                            local okr, ev = pcall(eval_card, j, {
                                cardarea = G.hand, other_card = c, repetition = true,
                                end_of_round = true, card_effects = effects,
                            })
                            if okr and ev and ev.jokers and (ev.jokers.repetitions or 0) > 0 then
                                reps = reps + ev.jokers.repetitions
                            end
                        end
                    end
                end
                for ii = 1, #effects do
                    local e = effects[ii]
                    if type(e) == 'table' and type(e.h_dollars) == 'number' and e.h_dollars > 0 then
                        earned = earned + e.h_dollars
                    end
                end
                ri = ri + 1
            end
        end
    end
    if earned > 0 then
        pcall(ease_dollars, earned)
        pcall(card_eval_status_text, card, 'dollars', earned)
        pcall(function() card:juice_up(0.3, 0.2) end)
        print('[jimbo_jokers] 二律背反回合结束补算：+$' .. tostring(earned))
    end
end

SMODS.Joker {
    key = 'duality',
    config = {},
    loc_txt = {
        name = '二律背反',
        text = {
            '计分的打出牌同时视为{C:attention}在手牌中{}',
            '（钢铁、男爵、射月等手牌效果对它生效）',
            '哑剧 / 红封按手牌侧再重触发',
            '回合结束时，打出的黄金牌、蓝封同样生效',
        },
    },
    atlas = 'jk_atlas',
    pos = { x = 0, y = 3 },
    rarity = 2,
    cost = 5,
    blueprint_compat = false,
    eternal_compat = true,
    discovered = true,
    unlocked = true,
    calculate = function(self, card, context)
        if context.setting_blind and not context.blueprint then
            duality_reset()
            return
        end
        if context.individual and context.cardarea == G.play and context.other_card and not context.blueprint then
            return duality_hand_effects(card, context)
        end
        if context.end_of_round and not context.game_over and not context.individual and not context.repetition and not context.blueprint then
            duality_settle_end_of_round(card)
            duality_reset()
            return
        end
    end,
}

-- ============================================================
-- 新小丑全局钩子
-- ============================================================
-- 衔尾蛇：把本次出牌所有小丑的 joker_main 数值效果合并成 3 倍（避免递归重跑触发）
local OURO_ADD_KEYS = {
    'chips', 'h_chips', 'chip_mod',
    'mult', 'h_mult', 'mult_mod',
    'p_dollars', 'dollars', 'h_dollars',
    'score', 'h_score',
}
local OURO_MUL_KEYS = {
    'x_chips', 'xchips', 'Xchip_mod',
    'x_mult', 'Xmult', 'xmult', 'x_mult_mod', 'Xmult_mod',
    'xscore', 'x_score', 'h_x_score', 'h_xscore',
}
local function triple_joker_effect(ret)
    if type(ret) ~= 'table' then return ret end
    local out = {}
    for k, v in pairs(ret) do out[k] = v end
    local changed = false
    for _, k in ipairs(OURO_ADD_KEYS) do
        if type(out[k]) == 'number' then
            out[k] = out[k] * 3
            changed = true
        end
    end
    for _, k in ipairs(OURO_MUL_KEYS) do
        if type(out[k]) == 'number' then
            out[k] = out[k] ^ 3
            changed = true
        end
    end
    if changed and type(out.message) == 'string' then
        out.message = out.message .. ' ×3'
    end
    return out
end

if type(Card.calculate_joker) == 'function' then
    local prev_calculate_joker2 = Card.calculate_joker
    function Card:calculate_joker(context, ...)
        local ret, post = prev_calculate_joker2(self, context, ...)
        if context and not context.blueprint and (context.joker_main or context.individual) then
            local st = G and G.GAME and G.GAME.jimbo_jk
            if st and st.ouro_hand and type(ret) == 'table' then
                ret = triple_joker_effect(ret)
            end
        end
        return ret, post
    end
end

-- 沙漏：原版 joker_main 循环只认 mult_mod / chip_mod / Xmult_mod，交换不了筹码和倍率；
-- 这里在它自己的 joker_main 结算位置直接交换全局 mult / hand_chips 并刷新显示（右侧小丑接着算）
if type(Card.calculate_joker) == 'function' then
    local prev_calculate_joker3 = Card.calculate_joker
    function Card:calculate_joker(context, ...)
        local ret, post = prev_calculate_joker3(self, context, ...)
        if context and context.joker_main and not context.blueprint and ret
            and self.ability and self.config and self.config.center
            and self.config.center.key == K('hourglass')
            and type(mult) == 'number' and type(hand_chips) == 'number' then
            local old_mult = mult
            mult = mod_mult(hand_chips)
            hand_chips = mod_chips(old_mult)
            if type(update_hand_text) == 'function' then
                update_hand_text({ delay = 0 }, { chips = hand_chips, mult = mult })
            end
        end
        return ret, post
    end
end

-- 恶灵小丑：被标记的手牌永久保持失效（debuff），跨盲注不会恢复
if type(Card.set_debuff) == 'function' then
    local prev_set_debuff = Card.set_debuff
    function Card:set_debuff(debuff, ...)
        if self.ability and self.ability.jk_evil_dead then debuff = true end
        return prev_set_debuff(self, debuff, ...)
    end
end
if type(Card.load) == 'function' then
    local prev_card_load2 = Card.load
    function Card:load(...)
        prev_card_load2(self, ...)
        if self.ability and self.ability.jk_evil_dead and type(self.set_debuff) == 'function' then
            pcall(function() self:set_debuff(true) end)
        end
    end
end

-- 魔盒：Boss 限制条件（针/水）兜底，避免选盲注时序导致次数被重置
if type(Blind) == 'table' and type(Blind.press_play) == 'function' then
    local prev_press_play = Blind.press_play
    function Blind:press_play(...)
        local r = active_magic_restrict()
        if r and r.kind == 'needle' and G and G.GAME and G.GAME.current_round then
            G.GAME.current_round.hands_left = math.min(tonumber(G.GAME.current_round.hands_left) or 1, 1)
        end
        return prev_press_play(self, ...)
    end
end

-- 魔盒：Boss 限制条件（花色/人头牌失效）——由盲注本身统一判定，盒子卖掉也持续到本盲注结束
if type(Blind) == 'table' and type(Blind.debuff_card) == 'function' then
    local prev_blind_debuff = Blind.debuff_card
    function Blind:debuff_card(card, from_blind, ...)
        prev_blind_debuff(self, card, from_blind, ...)
        local r = active_magic_restrict()
        if magic_restrict_hits(r, card) then
            pcall(function() card:set_debuff(true) end)
            if card.debuff then card.debuffed_by_blind = true end
        end
    end
end
if type(Blind) == 'table' and type(Blind.defeat) == 'function' then
    local prev_blind_defeat = Blind.defeat
    function Blind:defeat(...)
        self.jbjk_restrict = nil
        local st = G and G.GAME and G.GAME.jimbo_jk
        if st then
            st.magic_restrict = nil
            st.magic_tooth_hand = nil
        end
        return prev_blind_defeat(self, ...)
    end
end

-- ============================================================
-- 跨模组钩子
-- ============================================================
local HK = rawget(_G, 'JIMBO_JOKER_HOOKS')
if type(HK) ~= 'table' then HK = {}; rawset(_G, 'JIMBO_JOKER_HOOKS', HK) end

function HK.hash_mult()
    if in_jokers(K('satoshi')) then return 2 end
    return 1
end

function HK.mine_mult()
    if in_jokers(K('overclock_joker')) then return 2 end
    return 1
end

function HK.btc_after_settle(s)
    if not s then return end
    if in_jokers(K('satoshi')) then
        local bonus = 0.001
        s.btc = (s.btc or 0) + bonus
        s.total_mined = (s.total_mined or 0) + bonus
        s.last_mined = (s.last_mined or 0) + bonus
        s.last_mined_usd = (s.last_mined_usd or 0) + bonus * (s.price or 0)
    end
    local oc = in_jokers(K('overclock_joker'))
    if oc and math.random() < 0.25 then
        for _, pid in ipairs(PART_ORDER) do
            if s.parts and (s.parts[pid] or 0) > 0 then
                s.parts[pid] = s.parts[pid] - 1
                pcall(card_eval_status_text, oc, 'extra', nil, nil, nil, { message = '矿机烧毁', colour = G.C.RED })
                print('[jimbo_jokers] 超频小丑烧掉了一台 ' .. tostring(pid))
                break
            end
        end
    end
end

function HK.on_stock_sold(ticker, profit)
    if not profit or profit <= 0 then return end
    if not (G and G.jokers and G.jokers.cards) then return end
    local changed = false
    for _, j in ipairs(G.jokers.cards) do
        local k = j.config and j.config.center and j.config.center.key
        if k == K('swing_trader') then
            local gain = (j.ability.extra and j.ability.extra.gain) or 2
            j.ability.extra.mult = (j.ability.extra.mult or 0) + gain
            changed = true
            pcall(card_eval_status_text, j, 'extra', nil, nil, nil, { message = '+' .. gain .. ' 倍率', colour = G.C.RED })
            pcall(function() j:juice_up(0.3, 0.2) end)
        end
    end
    if changed then print('[jimbo_jokers] 波段小丑成长：' .. tostring(ticker) .. ' 盈利 ' .. tostring(profit)) end
end

-- ============================================================
-- new_round：处理亡灵大麦克重生 / 手牌上限刷新 / 细菌每盲注标记
-- ============================================================
if type(new_round) == 'function' then
    local orig_new_round = new_round
    function new_round(...)
        orig_new_round(...)
        pcall(M.respawn_undead)
        pcall(normalize_slot_bonuses)
        pcall(install_handlimit_hooks)
        pcall(refresh_hand_limit)
        local st = G and G.GAME and G.GAME.jimbo_jk
        if st then st.bac_done = nil end
    end
end

print('[jimbo_jokers] loaded (小丑镇 · 新小丑合集 v1.5.2) — 31 张')