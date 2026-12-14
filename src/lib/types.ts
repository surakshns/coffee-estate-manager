export type Id = string

export interface Worker {
  id: Id
  name: string
  active: boolean
  default_weekly_amount: number
  default_days_worked?: number
  created_at?: string
}

export interface WeeklyPayment {
  id: Id
  worker_id: Id
  week_start: string
  amount: number
  excluded?: boolean
  days_worked?: number | null
  daily_rate?: number | null
  loan_deduction?: number
}

export interface WorkerLoan {
  id: Id
  worker_id: Id
  loan_date: string
  amount: number
  kind: 'advance' | 'repayment'
  notes: string
}

export interface LabourDailyRate {
  id: Id
  rate_year: number
  effective_from?: string
  daily_rate: number
}

export interface ExpenseCategory {
  id: Id
  name: string
  archived: boolean
}

export interface Expense {
  id: Id
  expense_date: string
  category_id: Id
  description: string
  amount: number
  expense_categories?: Pick<ExpenseCategory, 'name'> | null
}

export interface CoffeePrice {
  id: Id
  price_date: string
  coffee_type: string
  grade: string
  source: string
  price_per_kg: number
}

export interface MonthlyGuideEntry {
  id: Id
  month_number: number
  title: string
  notes: string
  created_at: string
  updated_at?: string
}

export type HarvestCrop = 'COFFEE' | 'PEPPER' | 'ARECANUT'
export type CoffeeVariety = 'ROBUSTA' | 'ARABICA'
export type CoffeeForm = 'CHERRY' | 'PARCHMENT'
export type CropQuantityUnit = 'bag' | 'kg' | 'tonne'
export interface CropRecordDetails {
  crop?: HarvestCrop
  coffee_variety?: CoffeeVariety | null
  coffee_form?: CoffeeForm | null
  quantity?: number | null
  quantity_unit?: CropQuantityUnit
}

export interface ProductionRecord extends CropRecordDetails {
  id: Id
  production_year: number
  bags_produced: number | null
  bag_weight_kg: number | null
  harvest_date?: string | null
  notes: string | null
}

export interface Sale extends CropRecordDetails {
  id: Id
  sale_date: string
  production_year: number
  bags_sold: number | null
  selling_price_per_bag: number | null
  bag_weight_kg?: number | null
  unit_price?: number | null
  price_unit?: CropQuantityUnit
  total_amount?: number
  notes?: string | null
  buyer: string
}

export interface PropertyDocument {
  id: Id
  title: string
  document_date: string | null
  category: string
  notes: string
  file_path: string
  file_name: string
  file_type: string | null
  file_size: number | null
  created_at: string
  encryption_version?: number
  encrypted_metadata?: string | null
}

export interface EstateData {
  workers: Worker[]
  weeklyPayments: WeeklyPayment[]
  workerLoans: WorkerLoan[]
  labourRates: LabourDailyRate[]
  categories: ExpenseCategory[]
  expenses: Expense[]
  prices: CoffeePrice[]
  monthlyGuideEntries: MonthlyGuideEntry[]
  production: ProductionRecord[]
  sales: Sale[]
  documents: PropertyDocument[]
}

export type Dataset = keyof EstateData
