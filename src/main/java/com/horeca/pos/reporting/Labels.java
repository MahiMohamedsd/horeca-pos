package com.horeca.pos.reporting;

import java.util.Locale;
import java.util.Map;

/** Report titles and column headers in French, English and Arabic (TRV-06). */
final class Labels {

    private Labels() {}

    private static final Map<String, String[]> TEXT = Map.ofEntries(
        // titles
        Map.entry("sales", new String[] {"Ventes", "Sales", "المبيعات"}),
        Map.entry("items", new String[] {"Articles", "Items", "الأصناف"}),
        Map.entry("stock", new String[] {"Stock", "Stock", "المخزون"}),
        Map.entry("losses", new String[] {"Pertes", "Losses", "الخسائر"}),
        Map.entry("purchases", new String[] {"Achats", "Purchases", "المشتريات"}),
        Map.entry("expenses", new String[] {"Dépenses", "Expenses", "المصاريف"}),
        Map.entry("cash", new String[] {"Caisse", "Cash register", "الصندوق"}),
        Map.entry("servers", new String[] {"Serveurs", "Servers", "النُدُل"}),
        Map.entry("partners", new String[] {"Plateformes", "Platforms", "المنصات"}),
        Map.entry("finance", new String[] {"Tableau financier", "Financial dashboard", "اللوحة المالية"}),
        // table titles
        Map.entry("byDay", new String[] {"Par jour", "By day", "حسب اليوم"}),
        Map.entry("byChannel", new String[] {"Par canal", "By channel", "حسب القناة"}),
        Map.entry("byMethod", new String[] {"Encaissements par mode", "Payments by method", "التحصيل حسب الطريقة"}),
        Map.entry("levels", new String[] {"Niveaux actuels", "Current levels", "المستويات الحالية"}),
        Map.entry("movements", new String[] {"Mouvements de la période", "Movements in the period", "حركات الفترة"}),
        Map.entry("physicalLosses", new String[] {"Pertes physiques", "Physical losses", "خسائر مادية"}),
        Map.entry("financialLosses", new String[] {"Pertes financières (impayés)", "Financial losses (unpaid)", "خسائر مالية (غير مدفوعة)"}),
        Map.entry("bySupplier", new String[] {"Par fournisseur", "By supplier", "حسب المورد"}),
        Map.entry("list", new String[] {"Détail", "Details", "التفاصيل"}),
        Map.entry("byCategory", new String[] {"Par catégorie", "By category", "حسب الفئة"}),
        Map.entry("sessions", new String[] {"Sessions de caisse", "Register sessions", "جلسات الصندوق"}),
        Map.entry("indicators", new String[] {"Indicateurs", "Indicators", "المؤشرات"}),
        Map.entry("cashFlow", new String[] {"Trésorerie", "Cash flow", "التدفق النقدي"}),
        // columns
        Map.entry("day", new String[] {"Jour", "Day", "اليوم"}),
        Map.entry("bills", new String[] {"Additions", "Bills", "الفواتير"}),
        Map.entry("gross", new String[] {"Brut", "Gross", "الإجمالي"}),
        Map.entry("discounts", new String[] {"Remises", "Discounts", "الخصومات"}),
        Map.entry("net", new String[] {"Net", "Net", "الصافي"}),
        Map.entry("averageTicket", new String[] {"Ticket moyen", "Average ticket", "متوسط الفاتورة"}),
        Map.entry("channel", new String[] {"Canal", "Channel", "القناة"}),
        Map.entry("method", new String[] {"Mode", "Method", "الطريقة"}),
        Map.entry("count", new String[] {"Nombre", "Count", "العدد"}),
        Map.entry("amount", new String[] {"Montant", "Amount", "المبلغ"}),
        Map.entry("item", new String[] {"Article", "Item", "الصنف"}),
        Map.entry("variant", new String[] {"Variante", "Variant", "النوع"}),
        Map.entry("quantity", new String[] {"Quantité", "Quantity", "الكمية"}),
        Map.entry("revenue", new String[] {"Chiffre d'affaires", "Revenue", "رقم الأعمال"}),
        Map.entry("materialCost", new String[] {"Coût matière", "Material cost", "تكلفة المواد"}),
        Map.entry("margin", new String[] {"Marge", "Margin", "الهامش"}),
        Map.entry("marginRate", new String[] {"Marge %", "Margin %", "الهامش %"}),
        Map.entry("ingredient", new String[] {"Ingrédient", "Ingredient", "المكوّن"}),
        Map.entry("unit", new String[] {"Unité", "Unit", "الوحدة"}),
        Map.entry("threshold", new String[] {"Seuil", "Threshold", "الحد الأدنى"}),
        Map.entry("low", new String[] {"Faible", "Low", "منخفض"}),
        Map.entry("kind", new String[] {"Type", "Kind", "النوع"}),
        Map.entry("description", new String[] {"Description", "Description", "الوصف"}),
        Map.entry("value", new String[] {"Valeur", "Value", "القيمة"}),
        Map.entry("reason", new String[] {"Motif", "Reason", "السبب"}),
        Map.entry("date", new String[] {"Date", "Date", "التاريخ"}),
        Map.entry("number", new String[] {"N°", "No.", "رقم"}),
        Map.entry("table", new String[] {"Table", "Table", "الطاولة"}),
        Map.entry("supplier", new String[] {"Fournisseur", "Supplier", "المورد"}),
        Map.entry("reference", new String[] {"Référence", "Reference", "المرجع"}),
        Map.entry("total", new String[] {"Total", "Total", "المجموع"}),
        Map.entry("category", new String[] {"Catégorie", "Category", "الفئة"}),
        Map.entry("cashier", new String[] {"Caissier", "Cashier", "أمين الصندوق"}),
        Map.entry("opened", new String[] {"Ouverture", "Opened", "الفتح"}),
        Map.entry("closed", new String[] {"Clôture", "Closed", "الإغلاق"}),
        Map.entry("openingTotal", new String[] {"Fonds initial", "Opening float", "الرصيد الافتتاحي"}),
        Map.entry("expected", new String[] {"Théorique", "Expected", "النظري"}),
        Map.entry("counted", new String[] {"Compté", "Counted", "المعدود"}),
        Map.entry("difference", new String[] {"Écart", "Difference", "الفرق"}),
        Map.entry("server", new String[] {"Serveur", "Server", "النادل"}),
        Map.entry("orders", new String[] {"Commandes", "Orders", "الطلبات"}),
        Map.entry("units", new String[] {"Unités", "Units", "الوحدات"}),
        Map.entry("partner", new String[] {"Plateforme", "Platform", "المنصة"}),
        Map.entry("commission", new String[] {"Commission", "Commission", "العمولة"}),
        Map.entry("netExpected", new String[] {"Net attendu", "Net expected", "الصافي المنتظر"}),
        Map.entry("received", new String[] {"Reçu", "Received", "المستلم"}),
        Map.entry("balance", new String[] {"Solde", "Balance", "الرصيد"}),
        Map.entry("indicator", new String[] {"Indicateur", "Indicator", "المؤشر"}),
        // indicators
        Map.entry("refunds", new String[] {"Remboursements", "Refunds", "المبالغ المستردة"}),
        Map.entry("commissions", new String[] {"Commissions plateformes", "Platform commissions", "عمولات المنصات"}),
        Map.entry("physicalLossValue", new String[] {"Pertes physiques", "Physical losses", "خسائر مادية"}),
        Map.entry("financialLossValue", new String[] {"Pertes financières", "Financial losses", "خسائر مالية"}),
        Map.entry("expensesTotal", new String[] {"Charges", "Expenses", "المصاريف"}),
        Map.entry("result", new String[] {"Résultat de gestion", "Management result", "نتيجة التسيير"}),
        Map.entry("unknownCostLines", new String[] {"Lignes sans coût connu", "Lines without known cost", "أسطر بدون تكلفة معروفة"}),
        Map.entry("cashIn", new String[] {"Encaissements", "Money in", "المقبوضات"}),
        Map.entry("payoutsReceived", new String[] {"Reversements plateformes", "Platform payouts", "تحويلات المنصات"}),
        Map.entry("purchasesPaid", new String[] {"Achats payés", "Purchases paid", "المشتريات المدفوعة"}),
        Map.entry("netCashFlow", new String[] {"Flux net", "Net cash flow", "صافي التدفق"}),
        Map.entry("platformReceivable", new String[] {"Créances plateformes", "Platform receivables", "مستحقات المنصات"}),
        // notes
        Map.entry("noteResult", new String[] {
            "Indicateur de gestion, pas un bilan comptable. Le coût matière est celui des recettes au moment de la vente.",
            "Management indicator, not certified accounts. Material cost is the recipe cost at the time of sale.",
            "مؤشر تسيير وليس حسابات معتمدة. تكلفة المواد هي تكلفة الوصفة وقت البيع."}),
        Map.entry("noteUnknownCost", new String[] {
            "Certaines lignes n'ont pas de coût connu : coût matière et marge sont sous-estimés.",
            "Some lines have no known cost: material cost and margin are understated.",
            "بعض الأسطر بدون تكلفة معروفة: تكلفة المواد والهامش أقل من الواقع."})
    );

    /** Stored codes (channels, payment methods, stock movements, losses, expenses) shown in reports. */
    private static final Map<String, String[]> VALUES = Map.ofEntries(
        Map.entry("DINE_IN", new String[] {"Sur place", "Dine-in", "في المطعم"}),
        Map.entry("TAKEAWAY", new String[] {"À emporter", "Takeaway", "سفري"}),
        Map.entry("PHONE", new String[] {"Téléphone", "Phone", "هاتف"}),
        Map.entry("SOCIAL", new String[] {"Réseaux sociaux", "Social media", "شبكات التواصل"}),
        Map.entry("PLATFORM", new String[] {"Plateforme", "Platform", "منصة"}),
        Map.entry("CASH", new String[] {"Espèces", "Cash", "نقدًا"}),
        Map.entry("CARD", new String[] {"Carte", "Card", "بطاقة"}),
        Map.entry("ONLINE", new String[] {"En ligne", "Online", "عبر الإنترنت"}),
        Map.entry("RECEIPT", new String[] {"Réception", "Receipt", "استلام"}),
        Map.entry("CONSUMPTION", new String[] {"Consommation", "Consumption", "استهلاك"}),
        Map.entry("PRODUCTION_IN", new String[] {"Production (entrée)", "Production in", "إنتاج (دخول)"}),
        Map.entry("PRODUCTION_OUT", new String[] {"Production (sortie)", "Production out", "إنتاج (خروج)"}),
        Map.entry("RETURN", new String[] {"Retour", "Return", "إرجاع"}),
        Map.entry("LOSS", new String[] {"Perte", "Loss", "خسارة"}),
        Map.entry("INVENTORY_ADJUST", new String[] {"Ajustement d'inventaire", "Inventory adjustment", "تسوية الجرد"}),
        Map.entry("SUPPLIER_RETURN", new String[] {"Retour fournisseur", "Supplier return", "إرجاع للمورد"}),
        Map.entry("ORDER_CANCELLATION", new String[] {"Annulation de commande", "Order cancellation", "إلغاء طلب"}),
        Map.entry("MANUAL", new String[] {"Manuelle", "Manual", "يدوية"}),
        Map.entry("SALARY", new String[] {"Salaires", "Salaries", "الأجور"}),
        Map.entry("RENT", new String[] {"Loyer", "Rent", "الإيجار"}),
        Map.entry("ENERGY", new String[] {"Énergie", "Energy", "الطاقة"}),
        Map.entry("PACKAGING", new String[] {"Emballages", "Packaging", "التغليف"}),
        Map.entry("MAINTENANCE", new String[] {"Entretien", "Maintenance", "الصيانة"}),
        Map.entry("OTHER", new String[] {"Autre", "Other", "أخرى"}),
        Map.entry("FIXED", new String[] {"Fixe", "Fixed", "ثابتة"}),
        Map.entry("VARIABLE", new String[] {"Variable", "Variable", "متغيرة"})
    );

    /** A stored code in {@code lang}; an unknown code is shown as it is, so a new value never breaks a report. */
    static String value(String code, String lang) {
        String[] t = code == null ? null : VALUES.get(code);
        if (t == null) {
            return code;
        }
        return switch (normalise(lang)) {
            case "en" -> t[1];
            case "ar" -> t[2];
            default -> t[0];
        };
    }

    /** The label in {@code lang} (fr, en or ar), falling back to French, then to the key. */
    static String get(String key, String lang) {
        String[] t = TEXT.get(key);
        if (t == null) {
            return key;
        }
        return switch (lang == null ? "fr" : lang.toLowerCase(Locale.ROOT)) {
            case "en" -> t[1];
            case "ar" -> t[2];
            default -> t[0];
        };
    }

    static String normalise(String lang) {
        String l = lang == null ? "fr" : lang.toLowerCase(Locale.ROOT);
        return switch (l) {
            case "en", "ar" -> l;
            default -> "fr";
        };
    }
}
