import { GlassWater, Baby, Banknote, Bike, BookOpen, Briefcase, Building2, Bus, Car, Church, CircleHelp, Droplets, Dumbbell, FileText, Flame, Fuel, Gift, GraduationCap, HandCoins, HandHeart, HeartPulse, House, Landmark, Laptop, Microscope, Package, PawPrint, PiggyBank, Pill, Plane, Receipt, Shield, Shirt, ShoppingBasket, Smartphone, Sparkles, Stethoscope, Store, Ticket, TrendingUp, Tv, Users, Utensils, Wallet, Wifi, Wrench, Zap, type LucideIcon } from 'lucide-react'
import type { AccountType, Category, Doc } from '../domain/types'

export const ICONS: Record<string, LucideIcon> = {
  maison: House, energie: Zap, eau: Droplets, bouteille: GlassWater, chauffage: Flame, menage: Sparkles, repas: Utensils, marche: ShoppingBasket, sante: HeartPulse, pharmacie: Pill, medecin: Stethoscope, examens: Microscope,
  voiture: Car, carburant: Fuel, bus: Bus, velo: Bike, wifi: Wifi, telephone: Smartphone, ecran: Tv, assurance: Shield, ecole: GraduationCap, livre: BookOpen, bebe: Baby, outils: Wrench, vetements: Shirt,
  famille: Users, solidarite: HandHeart, religion: Church, loisirs: Ticket, sport: Dumbbell, voyage: Plane, cadeau: Gift, animal: PawPrint, travail: Briefcase, ordinateur: Laptop, banque: Landmark, papiers: FileText,
  argent: Banknote, tontine: HandCoins, commerce: Store, immeuble: Building2, placement: TrendingUp, divers: Package, imprevu: CircleHelp, facture: Receipt,
}
const DEFAULTS: Record<string, string> = {
  logement: 'maison', electricite: 'energie', eau: 'eau', 'eau-minerale': 'bouteille', menage: 'menage', alimentation: 'repas', marche: 'marche', sante: 'sante', pharmacie: 'pharmacie', consultations: 'medecin', examens: 'examens',
  transport: 'voiture', carburant: 'carburant', internet: 'wifi', telephone: 'telephone', abonnements: 'ecran', assurances: 'assurance', education: 'ecole', entretien: 'outils', reparations: 'outils', habillement: 'vetements',
  famille: 'famille', social: 'solidarite', religion: 'religion', loisirs: 'loisirs', pro: 'travail', frais: 'banque', divers: 'divers', imprevus: 'imprevu',
  'ca-chauffage': 'chauffage', 'ca-hydro': 'energie', 'ca-eau': 'eau', 'ca-impots': 'banque', 'ca-admin': 'papiers', 'ca-transport': 'bus',
}
const INCOME: Record<string, string> = { 'rev-1': 'argent', 'rev-2': 'cadeau', 'rev-4': 'commerce', 'rev-6': 'immeuble', 'rev-7': 'placement', 'rev-8': 'commerce' }
export const iconName = (c: Category | undefined) => c?.icon ?? (c ? DEFAULTS[c.id.replace(/^cat-/, '')] ?? INCOME[c.id] ?? (c.kind === 'revenu' ? 'argent' : 'facture') : 'facture')
export function CategoryIcon({ doc, id, size = 20 }: { doc: Doc; id: string; size?: number }) {
  const c = doc.categories.find((x) => x.id === id), Icon = ICONS[iconName(c)] ?? Receipt
  return <i className={'cat ' + (c?.kind === 'revenu' ? 'in' : '')} aria-hidden><Icon style={{ width: size, height: size }} /></i>
}
export const ACCOUNT_ICONS: Record<AccountType, LucideIcon> = { banque: Landmark, especes: Banknote, mobile: Smartphone, epargne: PiggyBank, placement: TrendingUp }
export { Wallet }
