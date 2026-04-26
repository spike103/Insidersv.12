import React, { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { supabase } from './supabase.js'
import { useAuth } from './useAuth.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const { session, user: authUser, loading: authLoading } = useAuth()
  const [profile, setProfile] = useState(null)
  const [bets, setBets] = useState([])
  const [profileLoading, setProfileLoading] = useState(false)
  const [error, setError] = useState(null)

  // Helper : convertit row DB → format frontend (camelCase)
  const dbProfileToFrontend = (row) => ({
    id: row.id,
    username: row.username,
    pseudo: row.username, // back-compat
    firstName: row.first_name || '',
    lastName: row.last_name || '',
    email: row.email || '',
    createdAt: row.created_at,
    bankrollStart: Number(row.bankroll_start),
    bankrollCurrent: Number(row.bankroll_current),
    currency: row.currency || '€',
    plan: row.plan || 'free',
    monthlyBetCount: row.monthly_bet_count || 0,
    monthlyResetAt: row.monthly_reset_at,
    adCredits: row.ad_credits || { addBet: 0, customPlayer: 0, insightUnlock: 0 },
    privacy: {
      showStats: row.privacy_show_stats || 'friends',
      showPendingBets: row.privacy_show_pending_bets || 'friends',
      showInLeaderboard: row.privacy_show_in_leaderboard !== false,
    },
    lastBookmaker: row.last_bookmaker || '',
    strategy: row.strategy || { flatAmount: 10, percentAmount: 2 },
    goals: row.goals || {},
    customPlayers: row.custom_players || [],
    customBetTypes: row.custom_bet_types || [],
    onboardingDone: row.onboarding_done === true,
    alertsIgnored: row.alerts_ignored || [],
    alertsActivated: row.alerts_activated || [],
  })

  const dbBetToFrontend = (row) => ({
    id: row.id,
    userId: row.user_id,
    createdAt: row.created_at,
    status: row.status,
    sport: row.sport,
    mode: row.mode,
    stake: Number(row.stake),
    odd: Number(row.odd),
    date: row.bet_date,
    tour: row.tour,
    surface: row.surface,
    bookmaker: row.bookmaker,
    confidence: row.confidence,
    reflectionSeconds: row.reflection_seconds,
    cashout: row.cashout_amount ? Number(row.cashout_amount) : null,
    // Étend avec les champs du jsonb data
    ...(row.data || {}),
  })

  // 1. Charge le profil dès qu'on a un user authentifié
  const loadProfile = useCallback(async (userId) => {
    if (!userId) return
    setProfileLoading(true)
    setError(null)
    try {
      const { data, error: pErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single()

      if (pErr) {
        // Si pas de profil (cas rare où le trigger handle_new_user a échoué) : on en crée un
        if (pErr.code === 'PGRST116') {
          // Pas de profil trouvé — il devrait avoir été créé par le trigger
          // Essai : récupérer username depuis user_metadata
          const meta = authUser?.user_metadata || {}
          const fallbackUsername = meta.username || `user_${userId.slice(0, 8)}`
          const { data: created, error: createErr } = await supabase
            .from('profiles')
            .insert({
              id: userId,
              username: fallbackUsername,
              first_name: meta.first_name || '',
              last_name: meta.last_name || '',
              email: authUser?.email,
              bankroll_start: meta.bankroll_start || 500,
              bankroll_current: meta.bankroll_start || 500,
            })
            .select()
            .single()
          if (createErr) throw createErr
          setProfile(dbProfileToFrontend(created))
        } else {
          throw pErr
        }
      } else {
        setProfile(dbProfileToFrontend(data))
      }
    } catch (e) {
      console.error('[loadProfile]', e)
      setError(e.message)
    } finally {
      setProfileLoading(false)
    }
  }, [authUser])

  // 2. Charge les bets
  const loadBets = useCallback(async (userId) => {
    if (!userId) return
    try {
      const { data, error: bErr } = await supabase
        .from('bets')
        .select('*')
        .eq('user_id', userId)
        .order('bet_date', { ascending: false })
      if (bErr) throw bErr
      setBets((data || []).map(dbBetToFrontend))
    } catch (e) {
      console.error('[loadBets]', e)
    }
  }, [])

  // 3. Effet : quand un user se connecte, charger profile + bets
  useEffect(() => {
    if (authUser?.id) {
      loadProfile(authUser.id)
      loadBets(authUser.id)
    } else {
      setProfile(null)
      setBets([])
    }
  }, [authUser?.id, loadProfile, loadBets])

  // ============ ACTIONS ============

  // SIGNUP : email/password + profile data
  const signup = async ({ firstName, lastName, email, password, username, bankrollStart }) => {
    const cleanUsername = (username || '').trim().toLowerCase()
    if (!cleanUsername) return { ok: false, error: 'Username obligatoire' }

    // 1. Vérifier que le username n'est pas pris (table publique avec policy "anyone can read leaderboard")
    const { data: existing } = await supabase
      .from('profiles')
      .select('id')
      .eq('username', cleanUsername)
      .maybeSingle()
    if (existing) return { ok: false, error: 'Username déjà pris' }

    // 2. Inscription Supabase Auth — le trigger créera automatiquement le profil
    const { data, error: signErr } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          username: cleanUsername,
          first_name: firstName,
          last_name: lastName,
          bankroll_start: Number(bankrollStart) || 500,
        },
        emailRedirectTo: `${window.location.origin}/`,
      },
    })

    if (signErr) return { ok: false, error: signErr.message }

    // 3. Mettre à jour le profil avec la bankroll (le trigger n'a pas accès aux options.data.bankroll_start)
    if (data.user) {
      await supabase
        .from('profiles')
        .update({
          bankroll_start: Number(bankrollStart) || 500,
          bankroll_current: Number(bankrollStart) || 500,
        })
        .eq('id', data.user.id)
    }

    // Si confirm-email actif, l'user n'est pas connecté immédiatement
    return {
      ok: true,
      needsEmailConfirmation: !data.session, // si session = null, faut confirmer email
    }
  }

  const login = async (email, password) => {
    const { error: lErr } = await supabase.auth.signInWithPassword({ email, password })
    if (lErr) return { ok: false, error: lErr.message }
    return { ok: true }
  }

  const loginWithMagicLink = async (email) => {
    const { error: mErr } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/` },
    })
    if (mErr) return { ok: false, error: mErr.message }
    return { ok: true }
  }

  const logout = async () => {
    await supabase.auth.signOut()
    setProfile(null)
    setBets([])
  }

  const updateProfile = async (patch) => {
    if (!profile?.id) return { ok: false }
    // Convert frontend → DB columns
    const dbPatch = {}
    if ('firstName' in patch) dbPatch.first_name = patch.firstName
    if ('lastName' in patch) dbPatch.last_name = patch.lastName
    if ('bankrollStart' in patch) dbPatch.bankroll_start = patch.bankrollStart
    if ('bankrollCurrent' in patch) dbPatch.bankroll_current = patch.bankrollCurrent
    if ('currency' in patch) dbPatch.currency = patch.currency
    if ('plan' in patch) dbPatch.plan = patch.plan
    if ('monthlyBetCount' in patch) dbPatch.monthly_bet_count = patch.monthlyBetCount
    if ('monthlyResetAt' in patch) dbPatch.monthly_reset_at = patch.monthlyResetAt
    if ('adCredits' in patch) dbPatch.ad_credits = patch.adCredits
    if ('lastBookmaker' in patch) dbPatch.last_bookmaker = patch.lastBookmaker
    if ('strategy' in patch) dbPatch.strategy = patch.strategy
    if ('goals' in patch) dbPatch.goals = patch.goals
    if ('customPlayers' in patch) dbPatch.custom_players = patch.customPlayers
    if ('customBetTypes' in patch) dbPatch.custom_bet_types = patch.customBetTypes
    if ('onboardingDone' in patch) dbPatch.onboarding_done = patch.onboardingDone
    if ('alertsIgnored' in patch) dbPatch.alerts_ignored = patch.alertsIgnored
    if ('alertsActivated' in patch) dbPatch.alerts_activated = patch.alertsActivated
    if ('privacy' in patch) {
      dbPatch.privacy_show_stats = patch.privacy.showStats
      dbPatch.privacy_show_pending_bets = patch.privacy.showPendingBets
      dbPatch.privacy_show_in_leaderboard = patch.privacy.showInLeaderboard
    }

    // Optimistic update
    setProfile(p => ({ ...p, ...patch, privacy: patch.privacy ? { ...p.privacy, ...patch.privacy } : p.privacy }))

    const { error: uErr } = await supabase
      .from('profiles')
      .update(dbPatch)
      .eq('id', profile.id)
    if (uErr) {
      console.error('[updateProfile]', uErr)
      // Revert : reload from DB
      loadProfile(profile.id)
      return { ok: false, error: uErr.message }
    }
    return { ok: true }
  }

  // ============ BETS ============

  const addBet = async (bet) => {
    if (!profile?.id) return null
    // Split champs colonnes vs jsonb data
    const {
      status, sport, mode, stake, odd, date, tour, surface, bookmaker, confidence, reflectionSeconds, cashout,
      ...dataFields
    } = bet
    const row = {
      user_id: profile.id,
      status: status || 'pending',
      sport: sport || 'tennis',
      mode: mode || 'simple',
      stake: Number(stake),
      odd: Number(odd),
      bet_date: date || new Date().toISOString(),
      tour, surface, bookmaker, confidence,
      reflection_seconds: reflectionSeconds,
      cashout_amount: cashout,
      data: dataFields,
    }
    const { data: inserted, error: insErr } = await supabase
      .from('bets')
      .insert(row)
      .select()
      .single()
    if (insErr) {
      console.error('[addBet]', insErr)
      return null
    }
    const newBet = dbBetToFrontend(inserted)
    setBets(prev => [newBet, ...prev])
    // Increment monthly counter
    await updateProfile({ monthlyBetCount: (profile.monthlyBetCount || 0) + 1 })
    return newBet
  }

  const updateBet = async (id, patch) => {
    const dbPatch = {}
    if ('status' in patch) dbPatch.status = patch.status
    if ('cashout' in patch) dbPatch.cashout_amount = patch.cashout
    // Optimistic
    setBets(prev => prev.map(b => b.id === id ? { ...b, ...patch } : b))
    const { error: uErr } = await supabase
      .from('bets')
      .update(dbPatch)
      .eq('id', id)
    if (uErr) {
      console.error('[updateBet]', uErr)
      loadBets(profile?.id)
    }
  }

  const deleteBet = async (id) => {
    setBets(prev => prev.filter(b => b.id !== id))
    const { error: dErr } = await supabase.from('bets').delete().eq('id', id)
    if (dErr) {
      console.error('[deleteBet]', dErr)
      loadBets(profile?.id)
    }
  }

  // Settle un match individuel d'un combiné
  const settleComboMatch = async (betId, matchIdx, matchStatus) => {
    const bet = bets.find(b => b.id === betId)
    if (!bet || bet.mode !== 'combine' || !bet.matches) return
    const newMatches = bet.matches.map((m, i) =>
      i === matchIdx ? { ...m, status: matchStatus } : m
    )
    const allSettled = newMatches.every(m => m.status && m.status !== 'pending')
    let comboStatus = bet.status
    if (allSettled) {
      const anyLost = newMatches.some(m => m.status === 'lost')
      comboStatus = anyLost ? 'lost' : 'won'
    }

    // Optimistic
    setBets(prev => prev.map(b => b.id === betId ? { ...b, matches: newMatches, status: comboStatus } : b))

    // Persist : on update le data jsonb (qui contient matches) + le status
    const newData = { ...(bets.find(b => b.id === betId)?.data || {}), matches: newMatches }
    const { error: uErr } = await supabase
      .from('bets')
      .update({ status: comboStatus, data: { ...bet.data, matches: newMatches } })
      .eq('id', betId)
    if (uErr) {
      console.error('[settleComboMatch]', uErr)
      loadBets(profile?.id)
    }
  }

  const value = {
    // session
    session,
    authUser,
    isAuth: !!authUser,
    isLoading: authLoading || profileLoading,
    error,

    // profile + bets
    profile,
    bets,

    // actions
    signup, login, loginWithMagicLink, logout,
    updateProfile,
    addBet, updateBet, deleteBet, settleComboMatch,

    // refresh
    refresh: () => { loadProfile(authUser?.id); loadBets(authUser?.id) },
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuthContext() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuthContext must be used within AuthProvider')
  return ctx
}
