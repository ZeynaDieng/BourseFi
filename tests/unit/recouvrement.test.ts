/** Règles du recouvrement des commissions : calcul, état de chaque élève, numéro, montant en lettres. */
import { describe, it, expect } from 'vitest'
import { calculerCommission, etatRecouvrement, montantEnLettres, nombreEnLettres, numeroBordereau, scolariteDeReference } from '../../server/utils/recouvrement'

const tarifs = [
  { status: 'ARCHIVED', isDefault: true, montant: 9_000_000, montantBourse: null },
  { status: 'ACTIVE', isDefault: false, montant: 1_000_000, montantBourse: null },
  { status: 'ACTIVE', isDefault: true, montant: 1_500_000, montantBourse: 1_200_000 },
]

describe('calcul de la commission', () => {
  it('montant fixe par élève', () => {
    expect(calculerCommission({ commissionType: 'FIXED_AMOUNT', commissionValue: 25_000 }, tarifs)).toMatchObject({ montant: 25_000, probleme: null })
  })

  it('pourcentage de la scolarité réellement payée (tarif actif par défaut, après bourse)', () => {
    expect(scolariteDeReference(tarifs)).toBe(1_200_000)
    expect(calculerCommission({ commissionType: 'PERCENTAGE', commissionValue: 10 }, tarifs)).toMatchObject({ montant: 120_000, baseCalcul: 1_200_000 })
  })

  it('montant saisi sur le dossier : prioritaire', () => {
    expect(calculerCommission({ commissionType: 'FIXED_AMOUNT', commissionValue: 25_000 }, tarifs, 30_000)).toMatchObject({ montant: 30_000, commissionType: 'MANUEL' })
  })

  it('non calculable : commission non configurée, ou scolarité inconnue en pourcentage', () => {
    expect(calculerCommission({ commissionType: 'FIXED_AMOUNT', commissionValue: 0 }, tarifs)).toMatchObject({ montant: 0, probleme: 'Commission de l’école non configurée' })
    expect(calculerCommission({ commissionType: 'PERCENTAGE', commissionValue: 10 }, [])).toMatchObject({ montant: 0, probleme: 'Scolarité de la formation inconnue' })
  })
})

describe('état de la commission d’un élève', () => {
  it('à confirmer → à facturer → facturé → payé', () => {
    expect(etatRecouvrement({ inscritEcoleAt: null, commissionStatus: 'EN_ATTENTE', bordereau: null })).toBe('A_CONFIRMER')
    expect(etatRecouvrement({ inscritEcoleAt: new Date(), commissionStatus: 'EN_ATTENTE', bordereau: null })).toBe('A_FACTURER')
    expect(etatRecouvrement({ inscritEcoleAt: new Date(), commissionStatus: 'FACTURE', bordereau: { status: 'EMIS' } })).toBe('FACTURE')
    expect(etatRecouvrement({ inscritEcoleAt: new Date(), commissionStatus: 'VALIDE', bordereau: { status: 'PAYE' } })).toBe('PAYE')
  })

  it('pas inscrit (au téléphone) : ni à appeler, ni facturable ; confirmé ensuite : à facturer', () => {
    expect(etatRecouvrement({ inscritEcoleAt: null, nonInscritAt: new Date(), commissionStatus: 'EN_ATTENTE', bordereau: null })).toBe('NON_INSCRIT')
    expect(etatRecouvrement({ inscritEcoleAt: new Date(), nonInscritAt: null, commissionStatus: 'EN_ATTENTE', bordereau: null })).toBe('A_FACTURER')
  })

  it('commission marquée payée par l’ancien système : jamais refacturée', () => {
    expect(etatRecouvrement({ inscritEcoleAt: null, commissionStatus: 'VALIDE', bordereau: null })).toBe('PAYE')
  })
})

describe('numéro et montant en lettres', () => {
  it('numéro séquentiel sur 4 chiffres', () => {
    expect(numeroBordereau(2026, 7)).toBe('BRD-2026-0007')
  })

  it.each([
    [1, 'un'], [17, 'dix-sept'], [21, 'vingt et un'], [71, 'soixante et onze'], [80, 'quatre-vingts'],
    [81, 'quatre-vingt-un'], [91, 'quatre-vingt-onze'], [100, 'cent'], [200, 'deux cents'], [201, 'deux cent un'],
    [1000, 'mille'], [2000, 'deux mille'], [80_000, 'quatre-vingt mille'], [200_000, 'deux cent mille'],
    [1_000_000, 'un million'], [2_480_000, 'deux millions quatre cent quatre-vingt mille'],
    [125_000, 'cent vingt-cinq mille'], [15_500, 'quinze mille cinq cents'],
  ])('%i → %s', (n, attendu) => {
    expect(nombreEnLettres(n)).toBe(attendu)
  })

  it('formule du bordereau', () => {
    expect(montantEnLettres(75_000)).toBe('Soixante-quinze mille francs CFA')
  })
})
