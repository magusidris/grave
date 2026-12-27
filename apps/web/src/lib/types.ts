export interface PublicSite {
  site: {
    name: string;
    address: string;
    phone: string | null;
    email: string | null;
    website: string | null;
    description: string | null;
    timezone: string;
  };
  plotTypes: {
    id: string;
    name: string;
    widthCm: number;
    heightCm: number;
    price: number;
    description: string | null;
    available: number;
  }[];
  clusters: {
    id: string;
    code: string;
    name: string;
    description: string | null;
    available: number;
    blocks: { id: string; name: string; available: number }[];
  }[];
  availability: {
    total: number;
    byType: { typeId: string; name: string; price: number; available: number }[];
  };
}

export interface PublicPlot {
  id: string;
  code: string;
  cluster: { id: string; code: string; name: string };
  block: { id: string; name: string };
  type: { id: string; name: string; widthCm: number; heightCm: number; price: number };
}

export interface DashboardData {
  generatedAt: string;
  today: string;
  metrics: {
    revenueMonth: number;
    outstanding: number;
    overdueAmount: number;
    overdueCount: number;
    pendingPaymentCount: number;
    pendingPaymentAmount: number;
    newRequestCount: number;
    expiringBookingCount: number;
    activeOrders: number;
    totalCustomers: number;
    totalPlots: number;
    availablePlots: number;
    reservedPlots: number;
    soldPlots: number;
    blockedPlots: number;
  };
  clusters: { id: string; code: string; name: string; total: number; available: number; reserved: number; sold: number; blocked: number }[];
  followUps: {
    overdueInvoices: {
      id: string;
      code: string;
      dueDate: string;
      remaining: number;
      customerName: string;
      orderCode: string;
      plotCode: string;
      daysOverdue: number;
    }[];
    pendingPayments: {
      id: string;
      code: string;
      amount: number;
      createdAt: string;
      invoiceId: string;
      invoiceCode: string;
      customerName: string;
      recordedByName: string | null;
    }[];
    expiringBookings: {
      id: string;
      code: string;
      expiresAt: string;
      customerName: string;
      plotCode: string;
      invoiceId: string | null;
      invoiceCode: string | null;
    }[];
    newRequests: {
      id: string;
      code: string;
      name: string;
      phone: string;
      message: string | null;
      createdAt: string;
      plotCode: string | null;
    }[];
  };
  recentPayments: { id: string; code: string; amount: number; paidAt: string; methodName: string; customerName: string; invoiceId: string }[];
  revenueTrend: { month: string; label: string; amount: number }[];
  monthRange: { from: string; to: string };
}

export interface PlotTypeItem {
  id: string;
  name: string;
  widthCm: number;
  heightCm: number;
  price: number;
  description: string | null;
  isActive: boolean;
  plotCount: number;
  availableCount: number;
}

export interface ClusterBlock {
  id: string;
  name: string;
  capacity: number;
  sortOrder: number;
  plotCount: number;
  counts: { available: number; reserved: number; sold: number; blocked: number };
}

export interface ClusterItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sortOrder: number;
  blocks: ClusterBlock[];
}

export type PlotDisplayStatus = "available" | "reserved" | "payment" | "paid" | "blocked";

export interface PlotBillingSummary {
  billedAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  pendingAmount: number;
  overdueAmount: number;
  invoiceCount: number;
  paidInvoiceCount: number;
}

export interface PlotPendingPayment {
  id: string;
  code: string;
  amount: number;
  paidAt: string;
  createdAt: string;
  methodName: string | null;
  invoiceId: string;
  invoiceCode: string;
}

export interface PlotItem {
  id: string;
  code: string;
  sequence: number;
  status: "available" | "reserved" | "sold" | "blocked";
  displayStatus: PlotDisplayStatus;
  blockReason: string | null;
  blockedAt: string | null;
  cluster: { id: string; code: string; name: string };
  block: { id: string; name: string; capacity: number };
  type: { id: string; name: string; widthCm: number; heightCm: number; price: number; isActive: boolean };
  activeOrder: { id: string; code: string; status: string; customerName: string } | null;
  billing: PlotBillingSummary | null;
  pendingPayment: PlotPendingPayment | null;
}

export interface Burial {
  id: string;
  orderId: string;
  deceasedName: string;
  deceasedNik: string | null;
  birthDate: string | null;
  deathDate: string;
  burialDate: string;
  notes: string | null;
  createdAt: string;
}

export interface PlotOrderInvoice {
  id: string;
  code: string;
  kind: string;
  installmentNo: number | null;
  totalAmount: number;
  paidAmount: number;
  remaining: number;
  dueDate: string;
  status: string;
}

export interface PlotDetail {
  plot: PlotItem;
  orders: {
    id: string;
    code: string;
    status: string;
    scheme: string;
    totalAmount: number;
    createdAt: string;
    customer: { id: string; fullName: string; phone: string };
    billing: PlotBillingSummary;
    billingState: "paid" | "payment" | "partial" | "unpaid";
    invoices: PlotOrderInvoice[];
  }[];
  burial: Burial | null;
}

export interface CustomerListItem {
  id: string;
  code: string;
  fullName: string;
  degreeName: string | null;
  identityTypeName: string | null;
  identityNumber: string | null;
  phone: string;
  email: string | null;
  archivedAt: string | null;
  createdAt: string;
  orderCount: number;
  activeOrderCount: number;
}

export interface EmergencyContact {
  id: string;
  relationshipId: number | null;
  relationshipName: string | null;
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
  isPrimary: boolean;
}

export interface CustomerDetail {
  customer: {
    id: string;
    code: string;
    fullName: string;
    degreeId: number | null;
    degreeName: string | null;
    identityTypeId: number | null;
    identityTypeName: string | null;
    identityNumber: string | null;
    phone: string;
    email: string | null;
    address: string | null;
    provinceId: number | null;
    provinceName: string | null;
    cityId: number | null;
    cityName: string | null;
    districtId: number | null;
    districtName: string | null;
    notes: string | null;
    archivedAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  emergencyContacts: EmergencyContact[];
  orders: { id: string; code: string; status: string; scheme: string; totalAmount: number; plotCode: string; createdAt: string }[];
}

export interface RequestItem {
  id: string;
  code: string;
  name: string;
  phone: string;
  email: string | null;
  message: string | null;
  status: "new" | "contacted" | "closed" | "converted";
  plot: { id: string; code: string } | null;
  convertedOrder: { id: string; code: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface RequestsPayload {
  items: RequestItem[];
  counts: { all: number; new: number; contacted: number; closed: number; converted: number };
}

export interface OrderListItem {
  id: string;
  code: string;
  status: "booking" | "active" | "completed" | "cancelled" | "expired";
  scheme: "full" | "installment";
  totalAmount: number;
  outstanding: number;
  invoiceCount: number;
  paidInvoiceCount: number;
  nextDueDate: string | null;
  plotTypeName: string;
  createdAt: string;
  expiresAt: string | null;
  completedAt: string | null;
  customer: { id: string; fullName: string; phone: string };
  plot: { id: string; code: string };
}

export interface OrderInvoice {
  id: string;
  code: string;
  kind: "full" | "down_payment" | "installment";
  installmentNo: number | null;
  totalAmount: number;
  paidAmount: number;
  remaining: number;
  dueDate: string;
  status: "issued" | "partially_paid" | "paid" | "overdue" | "void";
  issuedAt: string;
  paidAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface OrderSchedule {
  id: string;
  installmentNo: number;
  dueDate: string;
  amountDue: number;
  amountPaid: number;
  status: "pending" | "paid" | "overdue" | "cancelled";
  invoiceId: string;
  invoiceCode: string;
  invoiceStatus: string;
}

export interface OrderPayment {
  id: string;
  code: string;
  amount: number;
  paidAt: string;
  status: "pending" | "confirmed" | "rejected" | "voided";
  paymentMethodName: string;
  invoiceId: string;
  invoiceCode: string;
  reference: string | null;
  notes: string | null;
  createdAt: string;
  recordedByName: string | null;
  confirmedByName: string | null;
  confirmedAt: string | null;
  rejectReason: string | null;
  voidReason: string | null;
}

export interface OrderDetail {
  order: {
    id: string;
    code: string;
    status: "booking" | "active" | "completed" | "cancelled" | "expired";
    scheme: "full" | "installment";
    unitPrice: number;
    adminFee: number;
    totalAmount: number;
    expiresAt: string | null;
    notes: string | null;
    createdAt: string;
    completedAt: string | null;
    cancelledAt: string | null;
    cancelReason: string | null;
    requestId: string | null;
    plotTypeName: string;
    createdByName: string | null;
    customer: {
      id: string;
      code: string;
      fullName: string;
      phone: string;
      email: string | null;
      identityNumber: string | null;
      address: string | null;
    };
    plot: { id: string; code: string; cluster: { code: string; name: string }; block: { name: string } };
  };
  agreement: {
    id: string;
    totalAmount: number;
    downPayment: number;
    tenor: number;
    installmentAmount: number;
    finalInstallmentAmount: number;
    orderDate: string;
    lastPaymentDate: string;
    status: string;
  } | null;
  invoices: OrderInvoice[];
  schedules: OrderSchedule[];
  payments: OrderPayment[];
}

export interface InvoiceListItem {
  id: string;
  code: string;
  kind: "full" | "down_payment" | "installment";
  installmentNo: number | null;
  totalAmount: number;
  paidAmount: number;
  remaining: number;
  dueDate: string;
  status: "issued" | "partially_paid" | "paid" | "overdue" | "void";
  daysOverdue: number;
  order: { id: string; code: string; scheme: string };
  customer: { id: string; fullName: string; phone: string };
  plotCode: string;
}

export interface InvoicePayment {
  id: string;
  code: string;
  amount: number;
  paidAt: string;
  status: "pending" | "confirmed" | "rejected" | "voided";
  paymentMethodId: number;
  paymentMethodName: string;
  reference: string | null;
  notes: string | null;
  createdAt: string;
  recordedByName: string | null;
  confirmedByName: string | null;
  confirmedAt: string | null;
  rejectedByName: string | null;
  rejectedAt: string | null;
  rejectReason: string | null;
  voidedByName: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface InvoiceDetail {
  invoice: {
    id: string;
    code: string;
    kind: "full" | "down_payment" | "installment";
    installmentNo: number | null;
    totalAmount: number;
    paidAmount: number;
    remaining: number;
    dueDate: string;
    status: "issued" | "partially_paid" | "paid" | "overdue" | "void";
    issuedAt: string;
    paidAt: string | null;
    voidedAt: string | null;
    voidReason: string | null;
    daysOverdue: number;
    orderId: string;
    orderCode: string;
    orderStatus: string;
    scheme: string;
    customer: { id: string; code: string; fullName: string; phone: string };
    plot: { id: string; code: string; clusterName: string; blockName: string };
  };
  payments: InvoicePayment[];
}

export interface ReferenceData {
  degrees: { id: number; name: string }[];
  identityTypes: { id: number; name: string }[];
  relationships: { id: number; name: string }[];
  banks: { id: number; name: string; short_name: string }[];
  paymentMethods: { id: number; code: string; name: string }[];
  provinces: { id: number; name: string }[];
  cities: { id: number; province_id: number; name: string }[];
  districts: { id: number; city_id: number; name: string }[];
}

export interface UserItem {
  id: string;
  name: string;
  email: string;
  role: "developer" | "owner" | "manager" | "finance";
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface SiteBank {
  id: string;
  bankId: number;
  bankName: string;
  shortName: string;
  accountNumber: string;
  accountHolder: string;
  isPrimary: boolean;
}

export interface SitePayload {
  site: {
    id: string;
    code: string;
    name: string;
    address: string;
    phone: string | null;
    email: string | null;
    website: string | null;
    description: string | null;
    timezone: string;
  };
  banks: SiteBank[];
}

export interface AuditItem {
  id: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ReportSummary {
  period: { from: string; to: string; today: string; timezone: string };
  summary: {
    revenue: number;
    outstanding: number;
    overdueAmount: number;
    newOrders: number;
    billedPeriod: number;
    paymentCount: number;
    collectionRate: number;
  };
  byMethod: { methodName: string; count: number; amount: number }[];
  byCluster: { clusterId: string; clusterCode: string; clusterName: string; plotTypeName: string; orders: number; amount: number }[];
  aging: { current: number; days1to30: number; days31to60: number; days61to90: number; over90: number };
}
