<script setup lang="ts">
import { getAdminErrorMessage } from '~/utils/admin-error'

definePageMeta({ layout: 'portal', middleware: 'admin-auth' })
useSeoMeta({ title: 'Recouvrement des commissions — Admin BourseFi', robots: 'noindex' })

type Etat = 'A_CONFIRMER' | 'A_FACTURER' | 'NON_INSCRIT' | 'FACTURE' | 'PAYE'
type LigneEcole = {
  etablissementId: string
  nom: string
  isDirectPartner: boolean
  commissionType: string
  commissionValue: number
  aConfirmer: number
  nonInscrits: number
  aFacturer: number
  montantAFacturer: number
  nonCalculables: number
  facture: number
  paye: number
}
type Eleve = {
  id: string
  eleveNom: string
  telephone: string | null
  email: string | null
  formation: string
  niveau: string | null
  attestationNumber: string | null
  datePaiement: string | null
  inscritEcoleAt: string | null
  inscritEcoleParNom: string | null
  nonInscritAt: string | null
  appelNote: string | null
  dernierAppelAt: string | null
  etat: Etat
  bordereau: { id: string; numero: string; status: string } | null
  commission: { montant: number; probleme: string | null; commissionType: string; commissionValue: number; baseCalcul: number | null }
}
type Bordereau = {
  id: string
  numero: string
  status: 'EMIS' | 'PAYE' | 'ANNULE'
  nbEleves: number
  montantTotal: number
  dateEmission: string
  dateEcheance: string
  paidAt: string | null
  paymentMethod: string | null
  paymentRef: string | null
  cancelReason: string | null
  enRetard?: boolean
  etablissement?: { id: string; nom: string }
}
type Parametres = {
  raisonSociale: string
  ninea: string | null
  rccm: string | null
  adresse: string | null
  telephone: string | null
  email: string | null
  modalitesPaiement: string | null
  delaiPaiementJours: number
  signataire: string | null
}

const ETATS: Record<Etat, { label: string; cls: string }> = {
  A_CONFIRMER: { label: 'À appeler', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  A_FACTURER: { label: 'Inscrit · à facturer', cls: 'bg-sky-50 text-sky-800 ring-sky-200' },
  NON_INSCRIT: { label: 'Pas inscrit', cls: 'bg-slate-100 text-slate-600 ring-slate-200' },
  FACTURE: { label: 'Facturé', cls: 'bg-indigo-50 text-indigo-800 ring-indigo-200' },
  PAYE: { label: 'Payé', cls: 'bg-emerald-50 text-emerald-800 ring-emerald-200' },
}
const STATUTS_BORDEREAU: Record<Bordereau['status'], { label: string; cls: string }> = {
  EMIS: { label: 'En attente de paiement', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  PAYE: { label: 'Payé', cls: 'bg-emerald-50 text-emerald-800 ring-emerald-200' },
  ANNULE: { label: 'Annulé', cls: 'bg-slate-100 text-slate-600 ring-slate-200' },
}
const MODES = [
  { value: 'VIREMENT', label: 'Virement bancaire' },
  { value: 'WAVE', label: 'Wave' },
  { value: 'ORANGE_MONEY', label: 'Orange Money' },
  { value: 'CHEQUE', label: 'Chèque' },
  { value: 'ESPECES', label: 'Espèces' },
  { value: 'AUTRE', label: 'Autre' },
]

const fcfa = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} FCFA`
const date = (d: string | null) => (d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')
const configLabel = (e: { commissionType: string; commissionValue: number }) =>
  e.commissionValue > 0
    ? e.commissionType === 'PERCENTAGE' ? `${e.commissionValue} % de la scolarité` : `${fcfa(e.commissionValue)} / élève`
    : null

// ── Vue d'ensemble ──────────────────────────────────────────────────────────
const onglet = ref<'ecoles' | 'bordereaux'>('ecoles')
const { data: vue, refresh: refreshVue } = await useFetch<{ totaux: Record<string, number>; ecoles: LigneEcole[] }>('/api/admin/recouvrements')
const filtreBordereaux = ref<'' | 'EMIS' | 'PAYE' | 'ANNULE'>('')
const { data: bordereaux, refresh: refreshBordereaux } = await useFetch<Bordereau[]>('/api/admin/recouvrements/bordereaux', {
  query: computed(() => ({ status: filtreBordereaux.value || undefined })),
})
const rechercheEcole = ref('')
const ecolesAffichees = computed(() => {
  const q = rechercheEcole.value.trim().toLowerCase()
  return (vue.value?.ecoles ?? []).filter((e) => !q || e.nom.toLowerCase().includes(q))
})

// ── Détail d'une école ──────────────────────────────────────────────────────
const drawerOpen = ref(false)
const ecoleId = ref<string | null>(null)
const detail = ref<{ ecole: { id: string; nom: string; commissionType: string; commissionValue: number }; eleves: Eleve[]; bordereaux: Bordereau[] } | null>(null)
const chargement = ref(false)
const filtreEtat = ref<'' | Etat>('')
const selection = ref<string[]>([])

async function ouvrirEcole(id: string) {
  ecoleId.value = id
  drawerOpen.value = true
  filtreEtat.value = ''
  selection.value = []
  await chargerEcole()
  if (compteEtat('A_CONFIRMER')) filtreEtat.value = 'A_CONFIRMER'
}
async function chargerEcole() {
  if (!ecoleId.value) return
  chargement.value = true
  try {
    detail.value = await $fetch(`/api/admin/recouvrements/ecoles/${ecoleId.value}`)
    notes.value = Object.fromEntries((detail.value?.eleves ?? []).map((e) => [e.id, e.appelNote ?? '']))
  } catch (e) {
    alert(getAdminErrorMessage(e, 'Impossible de charger l’école.'))
  } finally {
    chargement.value = false
  }
}
async function toutRafraichir() {
  await Promise.all([chargerEcole(), refreshVue(), refreshBordereaux()])
}

const elevesAffiches = computed(() => (detail.value?.eleves ?? []).filter((e) => !filtreEtat.value || e.etat === filtreEtat.value))
const compteEtat = (etat: Etat) => (detail.value?.eleves ?? []).filter((e) => e.etat === etat).length
const selectionnables = computed(() => elevesAffiches.value.filter((e) => e.etat === 'A_CONFIRMER' || e.etat === 'A_FACTURER'))
const selectionnes = computed(() => (detail.value?.eleves ?? []).filter((e) => selection.value.includes(e.id)))
const aConfirmerSel = computed(() => selectionnes.value.filter((e) => e.etat === 'A_CONFIRMER'))
const aFacturerSel = computed(() => selectionnes.value.filter((e) => e.etat === 'A_FACTURER'))
const totalSel = computed(() => aFacturerSel.value.reduce((s, e) => s + e.commission.montant, 0))
const nonCalculablesSel = computed(() => aFacturerSel.value.filter((e) => e.commission.montant <= 0))
const toutCoche = computed(() => selectionnables.value.length > 0 && selectionnables.value.every((e) => selection.value.includes(e.id)))
function toutCocher() {
  selection.value = toutCoche.value ? [] : selectionnables.value.map((e) => e.id)
}

const action = ref(false)
// ── Appels de vérification : l'équipe appelle l'étudiant et note s'il est inscrit ──
type Decision = 'INSCRIT' | 'NON_INSCRIT' | 'A_APPELER'
const notes = ref<Record<string, string>>({})

async function suivi(ids: string[], body: { decision?: Decision; note?: string }) {
  if (!ids.length) return
  action.value = true
  try {
    await $fetch('/api/admin/recouvrements/suivi', { method: 'POST', body: { candidatureIds: ids, ...body } })
    selection.value = selection.value.filter((id) => !ids.includes(id) || !body.decision)
    await toutRafraichir()
  } catch (e) {
    alert(getAdminErrorMessage(e))
  } finally {
    action.value = false
  }
}
function enregistrerNote(e: Eleve) {
  const note = (notes.value[e.id] ?? '').trim()
  if (note === (e.appelNote ?? '')) return
  suivi([e.id], { note })
}

/** Numéro au format international (Sénégal : 9 chiffres commençant par 7 -> 221). */
function numeroInternational(tel: string | null) {
  let d = (tel || '').replace(/\D/g, '')
  if (d.length === 9 && d.startsWith('7')) d = `221${d}`
  return d.length >= 8 ? d : ''
}
const lienAppel = (e: Eleve) => (numeroInternational(e.telephone) ? `tel:+${numeroInternational(e.telephone)}` : '')
function lienWhatsapp(e: Eleve) {
  const num = numeroInternational(e.telephone)
  if (!num || !detail.value) return ''
  const prenom = e.eleveNom.split(' ')[0]
  const msg = `Bonjour ${prenom}, ici l'équipe BourseFi. Pouvez-vous nous confirmer que vous êtes bien inscrit(e) à ${detail.value.ecole.nom} pour la formation ${e.formation} ? Merci !`
  return `https://wa.me/${num}?text=${encodeURIComponent(msg)}`
}

async function genererBordereau() {
  if (!detail.value || !aFacturerSel.value.length) return
  if (nonCalculablesSel.value.length) {
    alert('Certains élèves ont une commission à 0 : configurez la commission de l’école (Catalogue → Partenaires) avant de les facturer.')
    return
  }
  if (!confirm(`Émettre un bordereau pour ${aFacturerSel.value.length} élève(s), total ${fcfa(totalSel.value)} ?\n\nUne fois émis, son contenu ne change plus (on peut l’annuler tant qu’il n’est pas payé).`)) return
  action.value = true
  const win = window.open('', '_blank')
  try {
    const res = await $fetch<{ bordereau: { id: string } }>('/api/admin/recouvrements/bordereaux', {
      method: 'POST',
      body: { etablissementId: detail.value.ecole.id, candidatureIds: aFacturerSel.value.map((e) => e.id) },
    })
    const url = `/api/admin/recouvrements/bordereaux/${res.bordereau.id}/document`
    if (win) win.location.href = url
    else window.open(url, '_blank')
    selection.value = []
    await toutRafraichir()
  } catch (e) {
    win?.close()
    alert(getAdminErrorMessage(e, 'Bordereau non émis.'))
  } finally {
    action.value = false
  }
}

// ── Règlement / annulation d'un bordereau ───────────────────────────────────
const paiement = reactive({ ouvert: false, bordereau: null as Bordereau | null, paidAt: '', paymentMethod: 'VIREMENT', paymentRef: '' })
function ouvrirPaiement(b: Bordereau) {
  Object.assign(paiement, { ouvert: true, bordereau: b, paidAt: new Date().toISOString().slice(0, 10), paymentMethod: 'VIREMENT', paymentRef: '' })
}
async function enregistrerPaiement() {
  if (!paiement.bordereau) return
  action.value = true
  try {
    await $fetch(`/api/admin/recouvrements/bordereaux/${paiement.bordereau.id}/payer`, {
      method: 'POST',
      body: { paidAt: paiement.paidAt, paymentMethod: paiement.paymentMethod, paymentRef: paiement.paymentRef || undefined },
    })
    paiement.ouvert = false
    await toutRafraichir()
  } catch (e) {
    alert(getAdminErrorMessage(e))
  } finally {
    action.value = false
  }
}
async function annuler(b: Bordereau) {
  const motif = prompt(`Annuler le bordereau ${b.numero} ?\nSes élèves redeviendront « à facturer ». Le numéro ne sera jamais réutilisé.\n\nMotif de l’annulation :`)
  if (motif === null) return
  if (motif.trim().length < 3) {
    alert('Indiquez un motif (au moins 3 caractères).')
    return
  }
  try {
    await $fetch(`/api/admin/recouvrements/bordereaux/${b.id}/annuler`, { method: 'POST', body: { motif: motif.trim() } })
    await toutRafraichir()
  } catch (e) {
    alert(getAdminErrorMessage(e))
  }
}
const documentUrl = (b: Bordereau) => `/api/admin/recouvrements/bordereaux/${b.id}/document`
const exportUrl = (b: Bordereau) => `/api/admin/recouvrements/bordereaux/${b.id}/export`

// ── Paramètres des bordereaux ───────────────────────────────────────────────
const params = reactive({ ouvert: false, form: null as Parametres | null })
async function ouvrirParametres() {
  try {
    params.form = await $fetch<Parametres>('/api/admin/recouvrements/parametres')
    params.ouvert = true
  } catch (e) {
    alert(getAdminErrorMessage(e))
  }
}
async function enregistrerParametres() {
  if (!params.form) return
  action.value = true
  try {
    await $fetch('/api/admin/recouvrements/parametres', { method: 'PUT', body: { ...params.form, delaiPaiementJours: Number(params.form.delaiPaiementJours) } })
    params.ouvert = false
  } catch (e) {
    alert(getAdminErrorMessage(e))
  } finally {
    action.value = false
  }
}
</script>

<template>
  <div class="flex min-h-screen">
    <AdminSidebar />
    <main class="min-w-0 flex-1 bg-slate-50 p-4 md:p-8">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 class="admin-page-title">Recouvrement des commissions</h1>
          <p class="admin-page-desc">
            Confirmez les inscriptions, émettez les bordereaux à envoyer aux écoles et enregistrez leurs règlements.
          </p>
        </div>
        <button type="button" class="admin-btn-secondary inline-flex items-center gap-1.5 text-xs" @click="ouvrirParametres">
          <span class="material-symbols-outlined text-[18px]">settings</span>
          Mentions des bordereaux
        </button>
      </div>

      <!-- Synthèse -->
      <div class="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div class="admin-card p-4">
          <p class="text-xs font-semibold text-slate-500">Étudiants à appeler</p>
          <p class="mt-1 font-headline text-2xl font-extrabold text-amber-700">{{ vue?.totaux.aConfirmer ?? 0 }}</p>
          <p class="text-[11px] text-slate-400">attestation obtenue, inscription à vérifier par téléphone</p>
        </div>
        <div class="admin-card p-4">
          <p class="text-xs font-semibold text-slate-500">À facturer</p>
          <p class="mt-1 font-headline text-2xl font-extrabold text-sky-700">{{ fcfa(vue?.totaux.montantAFacturer ?? 0) }}</p>
          <p class="text-[11px] text-slate-400">{{ vue?.totaux.aFacturer ?? 0 }} étudiant(s) inscrit(s), pas encore facturé(s)</p>
        </div>
        <div class="admin-card p-4">
          <p class="text-xs font-semibold text-slate-500">Facturé, en attente</p>
          <p class="mt-1 font-headline text-2xl font-extrabold text-indigo-700">{{ fcfa(vue?.totaux.facture ?? 0) }}</p>
          <p class="text-[11px] text-slate-400">{{ vue?.totaux.bordereauxEnAttente ?? 0 }} bordereau(x) émis non payé(s)</p>
        </div>
        <div class="admin-card p-4">
          <p class="text-xs font-semibold text-slate-500">Encaissé</p>
          <p class="mt-1 font-headline text-2xl font-extrabold text-emerald-700">{{ fcfa(vue?.totaux.paye ?? 0) }}</p>
          <p class="text-[11px] text-slate-400">bordereaux réglés</p>
        </div>
      </div>

      <!-- Onglets -->
      <div class="mt-6 flex gap-1 rounded-xl bg-slate-200/60 p-1 text-sm font-semibold sm:w-fit">
        <button type="button" class="flex-1 rounded-lg px-4 py-2" :class="onglet === 'ecoles' ? 'bg-white text-primary shadow-sm' : 'text-slate-600'" @click="onglet = 'ecoles'">
          Écoles
        </button>
        <button type="button" class="flex-1 rounded-lg px-4 py-2" :class="onglet === 'bordereaux' ? 'bg-white text-primary shadow-sm' : 'text-slate-600'" @click="onglet = 'bordereaux'">
          Bordereaux
        </button>
      </div>

      <!-- Écoles -->
      <section v-if="onglet === 'ecoles'" class="mt-4">
        <input v-model="rechercheEcole" type="search" class="admin-input w-full sm:max-w-sm" placeholder="Rechercher une école…">
        <div class="admin-table-shell mt-3 overflow-x-auto">
          <table class="admin-table min-w-[760px]">
            <thead>
              <tr>
                <th class="admin-th">École</th>
                <th class="admin-th">Commission</th>
                <th class="admin-th text-right">À appeler</th>
                <th class="admin-th text-right">À facturer</th>
                <th class="admin-th text-right">Facturé</th>
                <th class="admin-th text-right">Encaissé</th>
                <th class="admin-th" />
              </tr>
            </thead>
            <tbody>
              <tr v-if="!ecolesAffichees.length">
                <td colspan="7" class="admin-td py-8 text-center text-slate-500">Aucune école avec des élèves payés.</td>
              </tr>
              <tr v-for="e in ecolesAffichees" :key="e.etablissementId" class="hover:bg-slate-50">
                <td class="admin-td font-semibold text-primary">{{ e.nom }}</td>
                <td class="admin-td text-xs">
                  <span v-if="configLabel(e)" class="text-slate-700">{{ configLabel(e) }}</span>
                  <NuxtLink v-else to="/admin/catalogue/partenaires" class="font-semibold text-red-600 hover:underline">Non configurée →</NuxtLink>
                </td>
                <td class="admin-td text-right">
                  <span :class="e.aConfirmer ? 'font-bold text-amber-700' : 'text-slate-400'">{{ e.aConfirmer }}</span>
                  <span v-if="e.nonInscrits" class="block text-[11px] text-slate-400">{{ e.nonInscrits }} pas inscrit(s)</span>
                </td>
                <td class="admin-td text-right">
                  <span v-if="e.aFacturer" class="font-bold text-sky-700">{{ fcfa(e.montantAFacturer) }}</span>
                  <span v-else class="text-slate-400">—</span>
                  <span v-if="e.aFacturer" class="block text-[11px] text-slate-400">{{ e.aFacturer }} élève(s)</span>
                </td>
                <td class="admin-td text-right" :class="e.facture ? 'font-bold text-indigo-700' : 'text-slate-400'">{{ e.facture ? fcfa(e.facture) : '—' }}</td>
                <td class="admin-td text-right" :class="e.paye ? 'font-bold text-emerald-700' : 'text-slate-400'">{{ e.paye ? fcfa(e.paye) : '—' }}</td>
                <td class="admin-td text-right">
                  <button type="button" class="admin-btn-primary text-xs" @click="ouvrirEcole(e.etablissementId)">Gérer</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- Bordereaux -->
      <section v-else class="mt-4">
        <div class="flex flex-wrap gap-2 text-xs font-semibold">
          <button
            v-for="f in [{ v: '', l: 'Tous' }, { v: 'EMIS', l: 'En attente' }, { v: 'PAYE', l: 'Payés' }, { v: 'ANNULE', l: 'Annulés' }]"
            :key="f.v"
            type="button"
            class="rounded-full px-3 py-1.5 ring-1"
            :class="filtreBordereaux === f.v ? 'bg-primary text-white ring-primary' : 'bg-white text-slate-600 ring-slate-200'"
            @click="filtreBordereaux = f.v as typeof filtreBordereaux"
          >
            {{ f.l }}
          </button>
        </div>
        <div class="admin-table-shell mt-3 overflow-x-auto">
          <table class="admin-table min-w-[820px]">
            <thead>
              <tr>
                <th class="admin-th">N°</th>
                <th class="admin-th">École</th>
                <th class="admin-th">Émis le</th>
                <th class="admin-th">Échéance</th>
                <th class="admin-th text-right">Élèves</th>
                <th class="admin-th text-right">Montant</th>
                <th class="admin-th">Statut</th>
                <th class="admin-th" />
              </tr>
            </thead>
            <tbody>
              <tr v-if="!bordereaux?.length">
                <td colspan="8" class="admin-td py-8 text-center text-slate-500">Aucun bordereau.</td>
              </tr>
              <tr v-for="b in bordereaux" :key="b.id">
                <td class="admin-td font-mono text-xs font-bold text-primary">{{ b.numero }}</td>
                <td class="admin-td">{{ b.etablissement?.nom }}</td>
                <td class="admin-td text-xs">{{ date(b.dateEmission) }}</td>
                <td class="admin-td text-xs" :class="b.enRetard ? 'font-bold text-red-600' : ''">
                  {{ date(b.dateEcheance) }}<span v-if="b.enRetard" class="block text-[10px] uppercase">en retard</span>
                </td>
                <td class="admin-td text-right">{{ b.nbEleves }}</td>
                <td class="admin-td text-right font-bold">{{ fcfa(b.montantTotal) }}</td>
                <td class="admin-td">
                  <span class="inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ring-1" :class="STATUTS_BORDEREAU[b.status].cls">{{ STATUTS_BORDEREAU[b.status].label }}</span>
                  <span v-if="b.status === 'PAYE'" class="block text-[11px] text-slate-500">le {{ date(b.paidAt) }}{{ b.paymentRef ? ` · ${b.paymentRef}` : '' }}</span>
                </td>
                <td class="admin-td text-right">
                  <div class="inline-flex flex-nowrap items-center gap-1.5">
                    <a :href="documentUrl(b)" target="_blank" class="admin-btn-secondary text-xs" title="Ouvrir le bordereau (PDF)">PDF</a>
                    <a :href="exportUrl(b)" class="admin-btn-secondary text-xs" title="Télécharger les lignes (Excel)">CSV</a>
                    <button v-if="b.status === 'EMIS'" type="button" class="admin-btn-primary text-xs" @click="ouvrirPaiement(b)">Payé</button>
                    <button v-if="b.status === 'EMIS'" type="button" class="admin-btn-ghost text-xs text-red-600" @click="annuler(b)">Annuler</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </main>

    <!-- Détail d'une école -->
    <AdminDrawer v-model:open="drawerOpen" :title="detail?.ecole.nom ?? 'École'" size="2xl" @close="detail = null">
      <div v-if="chargement && !detail" class="py-10 text-center text-sm text-slate-500">Chargement…</div>
      <div v-else-if="detail" class="space-y-5">
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <span class="text-slate-500">Commission :</span>
          <strong v-if="configLabel(detail.ecole)" class="text-primary">{{ configLabel(detail.ecole) }}</strong>
          <NuxtLink v-else to="/admin/catalogue/partenaires" class="font-semibold text-red-600 hover:underline">non configurée — la configurer</NuxtLink>
        </div>


        <div class="flex flex-wrap gap-2 text-xs font-semibold">
          <button
            type="button"
            class="rounded-full px-3 py-1.5 ring-1"
            :class="filtreEtat === '' ? 'bg-primary text-white ring-primary' : 'bg-white text-slate-600 ring-slate-200'"
            @click="filtreEtat = ''; selection = []"
          >
            Tous ({{ detail.eleves.length }})
          </button>
          <button
            v-for="(meta, etat) in ETATS"
            :key="etat"
            type="button"
            class="rounded-full px-3 py-1.5 ring-1"
            :class="filtreEtat === etat ? 'bg-primary text-white ring-primary' : 'bg-white text-slate-600 ring-slate-200'"
            @click="filtreEtat = etat; selection = []"
          >
            {{ meta.label }} ({{ compteEtat(etat) }})
          </button>
        </div>

        <div class="overflow-x-auto rounded-xl border border-slate-200">
          <table class="w-full min-w-[640px] text-sm">
            <thead class="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th class="w-8 px-3 py-2"><input type="checkbox" :checked="toutCoche" :disabled="!selectionnables.length" @change="toutCocher"></th>
                <th class="px-3 py-2">Étudiant</th>
                <th class="px-3 py-2">Formation</th>
                <th class="min-w-[240px] px-3 py-2">Appel de vérification</th>
                <th class="px-3 py-2 text-right">Commission</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-if="!elevesAffiches.length">
                <td colspan="5" class="px-3 py-6 text-center text-slate-500">Aucun étudiant.</td>
              </tr>
              <tr v-for="e in elevesAffiches" :key="e.id" :class="selection.includes(e.id) ? 'bg-sky-50/60' : ''">
                <td class="px-3 py-2 align-top">
                  <input v-if="e.etat === 'A_CONFIRMER' || e.etat === 'A_FACTURER'" v-model="selection" type="checkbox" :value="e.id" :aria-label="`Sélectionner ${e.eleveNom}`">
                </td>
                <td class="px-3 py-2 align-top">
                  <p class="font-semibold text-slate-800">{{ e.eleveNom }}</p>
                  <p class="text-xs text-slate-500">{{ e.telephone || 'Pas de téléphone' }}<span v-if="e.email"> · {{ e.email }}</span></p>
                  <p class="font-mono text-[11px] text-slate-400">{{ e.attestationNumber || 'Attestation' }} · {{ date(e.datePaiement) }}</p>
                  <div v-if="e.etat === 'A_CONFIRMER' || e.etat === 'NON_INSCRIT'" class="mt-1.5 flex gap-1.5">
                    <a v-if="lienAppel(e)" :href="lienAppel(e)" class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-primary hover:bg-slate-50">
                      <span class="material-symbols-outlined text-[15px]">call</span>Appeler
                    </a>
                    <a v-if="lienWhatsapp(e)" :href="lienWhatsapp(e)" target="_blank" rel="noopener" class="inline-flex items-center gap-1 rounded-lg bg-[#25D366] px-2 py-1 text-[11px] font-bold text-white hover:opacity-90">
                      <span class="material-symbols-outlined text-[15px]">chat</span>WhatsApp
                    </a>
                  </div>
                </td>
                <td class="px-3 py-2 align-top text-xs text-slate-700">
                  {{ e.formation }}<span v-if="e.niveau" class="block text-slate-400">{{ e.niveau }}</span>
                </td>
                <td class="px-3 py-2 align-top">
                  <!-- À appeler : réponse en un clic -->
                  <div v-if="e.etat === 'A_CONFIRMER'" class="flex flex-wrap gap-1.5">
                    <button type="button" class="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50" :disabled="action" @click="suivi([e.id], { decision: 'INSCRIT' })">Inscrit ✓</button>
                    <button type="button" class="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-bold text-red-600 hover:bg-red-50 disabled:opacity-50" :disabled="action" @click="suivi([e.id], { decision: 'NON_INSCRIT' })">Pas inscrit ✗</button>
                  </div>
                  <div v-else>
                    <span class="inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ring-1" :class="ETATS[e.etat].cls">{{ ETATS[e.etat].label }}</span>
                    <span v-if="e.inscritEcoleAt" class="block text-[11px] text-slate-400">confirmé le {{ date(e.inscritEcoleAt) }}</span>
                    <span v-if="e.bordereau" class="block font-mono text-[11px] text-slate-500">{{ e.bordereau.numero }}</span>
                    <div v-if="e.etat === 'NON_INSCRIT'" class="mt-1 flex gap-2 text-[11px] font-semibold">
                      <button type="button" class="text-emerald-700 hover:underline" :disabled="action" @click="suivi([e.id], { decision: 'INSCRIT' })">Finalement inscrit</button>
                      <button type="button" class="text-slate-500 hover:underline" :disabled="action" @click="suivi([e.id], { decision: 'A_APPELER' })">Remettre à appeler</button>
                    </div>
                    <button v-if="e.etat === 'A_FACTURER'" type="button" class="mt-1 block text-[11px] font-semibold text-slate-500 hover:underline" :disabled="action" @click="suivi([e.id], { decision: 'A_APPELER' })">Annuler la confirmation</button>
                  </div>
                  <!-- Note d'appel (« Rappeler lundi », « Ne répond pas »…) -->
                  <input
                    v-if="e.etat === 'A_CONFIRMER' || e.etat === 'NON_INSCRIT' || e.etat === 'A_FACTURER'"
                    v-model="notes[e.id]"
                    maxlength="500"
                    class="mt-1.5 w-full rounded-lg border border-slate-200 px-2 py-1 text-[11px]"
                    placeholder="Note d’appel (ex : rappeler lundi)"
                    @change="enregistrerNote(e)"
                    @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
                  >
                  <span v-if="e.dernierAppelAt" class="block text-[10px] text-slate-400">Dernier appel : {{ date(e.dernierAppelAt) }}</span>
                </td>
                <td class="px-3 py-2 text-right align-top">
                  <span v-if="e.commission.montant > 0" class="font-bold">{{ fcfa(e.commission.montant) }}</span>
                  <span v-else class="text-xs font-semibold text-red-600">{{ e.commission.probleme }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="detail.bordereaux.length">
          <p class="text-xs font-bold uppercase tracking-wider text-slate-400">Bordereaux de l’école</p>
          <ul class="mt-2 space-y-2">
            <li v-for="b in detail.bordereaux" :key="b.id" class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 text-sm">
              <div>
                <span class="font-mono font-bold text-primary">{{ b.numero }}</span>
                <span class="ml-2 text-slate-500">{{ date(b.dateEmission) }} · {{ b.nbEleves }} élève(s) · <strong class="text-slate-800">{{ fcfa(b.montantTotal) }}</strong></span>
                <span class="ml-2 inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ring-1" :class="STATUTS_BORDEREAU[b.status].cls">{{ STATUTS_BORDEREAU[b.status].label }}</span>
              </div>
              <div class="flex gap-1.5">
                <a :href="documentUrl(b)" target="_blank" class="admin-btn-secondary text-xs">PDF</a>
                <a :href="exportUrl(b)" class="admin-btn-secondary text-xs">CSV</a>
                <button v-if="b.status === 'EMIS'" type="button" class="admin-btn-primary text-xs" @click="ouvrirPaiement(b)">Payé</button>
                <button v-if="b.status === 'EMIS'" type="button" class="admin-btn-ghost text-xs text-red-600" @click="annuler(b)">Annuler</button>
              </div>
            </li>
          </ul>
        </div>
      </div>

      <template #footer>
        <div v-if="selection.length" class="flex flex-wrap items-center justify-between gap-3">
          <p class="text-sm text-slate-600">
            <strong>{{ selection.length }}</strong> sélectionné(s)
            <span v-if="aFacturerSel.length"> · à facturer : <strong class="text-primary">{{ fcfa(totalSel) }}</strong></span>
          </p>
          <div class="flex flex-wrap gap-2">
            <button v-if="aConfirmerSel.length" type="button" class="admin-btn-secondary text-xs" :disabled="action" @click="suivi(aConfirmerSel.map((e) => e.id), { decision: 'INSCRIT' })">
              Tous inscrits ({{ aConfirmerSel.length }})
            </button>
            <button v-if="aFacturerSel.length" type="button" class="admin-btn-primary text-xs" :disabled="action" @click="genererBordereau">
              Émettre le bordereau ({{ aFacturerSel.length }})
            </button>
          </div>
        </div>
        <p v-else class="text-xs text-slate-500">
          Appelez chaque étudiant et répondez « Inscrit ✓ » ou « Pas inscrit ✗ ». Quand c’est fait, cochez les inscrits pour émettre le bordereau, envoyé une seule fois à l’école.
        </p>
      </template>
    </AdminDrawer>

    <!-- Règlement d'un bordereau : au-dessus du panneau -->
    <Teleport to="body">
      <div v-if="paiement.ouvert && paiement.bordereau" class="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/60 p-4">
        <form class="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-2xl" @submit.prevent="enregistrerPaiement">
          <div>
            <h2 class="font-headline text-lg font-bold text-primary">Règlement de {{ paiement.bordereau.numero }}</h2>
            <p class="text-sm text-slate-500">{{ fcfa(paiement.bordereau.montantTotal) }} — réglé en une seule fois.</p>
          </div>
          <label class="block">
            <span class="admin-label">Date du règlement</span>
            <input v-model="paiement.paidAt" type="date" required class="admin-input mt-1 w-full">
          </label>
          <label class="block">
            <span class="admin-label">Mode de paiement</span>
            <select v-model="paiement.paymentMethod" class="admin-input mt-1 w-full">
              <option v-for="m in MODES" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
          </label>
          <label class="block">
            <span class="admin-label">Référence (n° de virement, de chèque, transaction Wave…)</span>
            <input v-model="paiement.paymentRef" maxlength="120" class="admin-input mt-1 w-full">
          </label>
          <div class="flex justify-end gap-2">
            <button type="button" class="admin-btn-secondary text-xs" @click="paiement.ouvert = false">Annuler</button>
            <button type="submit" class="admin-btn-primary text-xs" :disabled="action">Enregistrer le règlement</button>
          </div>
        </form>
      </div>

      <!-- Mentions des bordereaux -->
      <div v-if="params.ouvert && params.form" class="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-slate-900/60 p-4">
        <form class="w-full max-w-xl space-y-3 rounded-2xl bg-white p-6 shadow-2xl" @submit.prevent="enregistrerParametres">
          <div>
            <h2 class="font-headline text-lg font-bold text-primary">Mentions des bordereaux</h2>
            <p class="text-sm text-slate-500">Imprimées sur chaque nouveau bordereau. Les bordereaux déjà émis gardent celles de leur émission.</p>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="block sm:col-span-2">
              <span class="admin-label">Raison sociale</span>
              <input v-model="params.form.raisonSociale" required maxlength="160" class="admin-input mt-1 w-full" placeholder="Ex : MATKAM — BourseFi">
            </label>
            <label class="block">
              <span class="admin-label">NINEA</span>
              <input v-model="params.form.ninea" maxlength="60" class="admin-input mt-1 w-full">
            </label>
            <label class="block">
              <span class="admin-label">RCCM</span>
              <input v-model="params.form.rccm" maxlength="80" class="admin-input mt-1 w-full">
            </label>
            <label class="block sm:col-span-2">
              <span class="admin-label">Adresse</span>
              <input v-model="params.form.adresse" maxlength="300" class="admin-input mt-1 w-full">
            </label>
            <label class="block">
              <span class="admin-label">Téléphone</span>
              <input v-model="params.form.telephone" maxlength="60" class="admin-input mt-1 w-full">
            </label>
            <label class="block">
              <span class="admin-label">Email</span>
              <input v-model="params.form.email" maxlength="160" class="admin-input mt-1 w-full">
            </label>
            <label class="block sm:col-span-2">
              <span class="admin-label">Modalités de règlement (banque, IBAN, numéro Wave / Orange Money…)</span>
              <textarea v-model="params.form.modalitesPaiement" rows="4" maxlength="1500" class="admin-input mt-1 w-full" />
            </label>
            <label class="block">
              <span class="admin-label">Délai de paiement (jours)</span>
              <input v-model.number="params.form.delaiPaiementJours" type="number" min="0" max="365" class="admin-input mt-1 w-full">
            </label>
            <label class="block">
              <span class="admin-label">Signataire</span>
              <input v-model="params.form.signataire" maxlength="160" class="admin-input mt-1 w-full" placeholder="Ex : La Directrice">
            </label>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" class="admin-btn-secondary text-xs" @click="params.ouvert = false">Fermer</button>
            <button type="submit" class="admin-btn-primary text-xs" :disabled="action">Enregistrer</button>
          </div>
        </form>
      </div>
    </Teleport>
  </div>
</template>
