import json, os, sys
OUT = sys.argv[1]

def money(a, c="USD"): return {"amount": a, "currency": c}
def manifest(issuer, as_of, files):
    m = {"ocf_version": "1.2.1", "file_type": "OCF_MANIFEST_FILE",
         "issuer": {"object_type": "ISSUER", "id": "issuer", "legal_name": issuer, "formation_date": "2024-01-02", "country_of_formation": "US", "country_subdivision_of_formation": "DE"},
         "as_of": as_of, "generated_at": as_of + "T12:00:00Z",
         "stock_plans_files": [], "stock_legend_templates_files": [], "stock_classes_files": [], "vesting_terms_files": [],
         "valuations_files": [], "transactions_files": [], "stakeholders_files": [],
         "comments": ["Hand-written FounderKit test package; md5 values are placeholders, as in the OCF samples."]}
    keys = {"stakeholders": "stakeholders_files", "classes": "stock_classes_files", "plans": "stock_plans_files", "tx": "transactions_files"}
    names = {"stakeholders": "Stakeholders.ocf.json", "classes": "StockClasses.ocf.json", "plans": "StockPlans.ocf.json", "tx": "Transactions.ocf.json"}
    for f in files: m[keys[f]].append({"filepath": "./" + names[f], "md5": "00000000000000000000000000000000"})
    return m
def person(id, name, rels=None, typ="INDIVIDUAL"):
    s = {"object_type": "STAKEHOLDER", "id": id, "name": {"legal_name": name}, "stakeholder_type": typ}
    if rels: s["current_relationships"] = rels
    return s
def cls(id, name, typ, seniority, prefix, **kw):
    c = {"object_type": "STOCK_CLASS", "id": id, "name": name, "class_type": typ, "default_id_prefix": prefix,
         "initial_shares_authorized": "100000000", "votes_per_share": "1", "seniority": seniority}
    c.update(kw); return c
def ratio_right(num, den, price, to="common"):
    return [{"type": "STOCK_CLASS_CONVERSION_RIGHT", "conversion_mechanism": {"type": "RATIO_CONVERSION", "conversion_price": money(price), "ratio": {"numerator": num, "denominator": den}, "rounding_type": "NORMAL"}, "converts_to_stock_class_id": to}]
def stock(id, sec, date, who, cl, qty, price, **kw):
    t = {"object_type": "TX_STOCK_ISSUANCE", "id": id, "security_id": sec, "custom_id": sec.upper(), "date": date, "stakeholder_id": who,
         "stock_class_id": cl, "share_price": money(price), "quantity": qty, "security_law_exemptions": [], "stock_legend_ids": []}
    t.update(kw); return t
def award(id, sec, date, who, qty, ctype="OPTION", plan="plan", **kw):
    t = {"object_type": "TX_EQUITY_COMPENSATION_ISSUANCE", "id": id, "security_id": sec, "custom_id": sec.upper(), "date": date,
         "stakeholder_id": who, "stock_plan_id": plan, "stock_class_id": "common", "compensation_type": ctype, "quantity": qty,
         "expiration_date": "2035-12-31", "security_law_exemptions": [], "termination_exercise_windows": []}
    if ctype.startswith("OPTION"): t["exercise_price"] = money("0.10")
    if ctype in ("CSAR", "SSAR"): t["base_price"] = money("0.10")
    t.update(kw); return t
def safe(id, sec, date, who, amount, timing=None, cap=None, discount=None, mfn=False):
    mech = {"type": "SAFE_CONVERSION", "conversion_mfn": mfn}
    if timing: mech["conversion_timing"] = timing
    if cap: mech["conversion_valuation_cap"] = money(cap)
    if discount: mech["conversion_discount"] = discount
    return {"object_type": "TX_CONVERTIBLE_ISSUANCE", "id": id, "security_id": sec, "custom_id": sec.upper(), "date": date, "stakeholder_id": who,
            "convertible_type": "SAFE", "investment_amount": money(amount), "seniority": 1, "security_law_exemptions": [],
            "conversion_triggers": [{"trigger_id": sec + ".T1", "type": "AUTOMATIC_ON_CONDITION", "trigger_condition": "Next equity financing",
                                     "conversion_right": {"type": "CONVERTIBLE_CONVERSION_RIGHT", "conversion_mechanism": mech, "converts_to_future_round": True}}]}
def write(name, files):
    d = os.path.join(OUT, name); os.makedirs(d, exist_ok=True)
    for fn, doc in files.items():
        with open(os.path.join(d, fn), "w") as f: json.dump(doc, f, indent=2); f.write("\n")

# 1. YC Post-Money Safe User Guide, Appendix II, Example 2, as an OCF package.
stake = [person("ada", "Ada Founder", ["FOUNDER"]), person("grace", "Grace Founder", ["FOUNDER"]),
         person("e1", "Employee One", ["EMPLOYEE"]), person("e2", "Employee Two", ["EMPLOYEE"]), person("e3", "Promised Grants", ["EMPLOYEE"]),
         person("inv-a", "Investor A", ["INVESTOR"], "INSTITUTION"), person("inv-b", "Investor B", ["INVESTOR"], "INSTITUTION")]
tx = [stock("s1", "cs-1", "2024-01-02", "ada", "common", "5000000", "0.0001", issuance_type="FOUNDERS_STOCK"),
      stock("s2", "cs-2", "2024-01-02", "grace", "common", "4250000", "0.0001", issuance_type="FOUNDERS_STOCK"),
      award("o1", "op-1", "2024-03-01", "e1", "200000"), award("o2", "op-2", "2024-03-01", "e2", "100000"), award("o3", "op-3", "2024-06-01", "e3", "350000"),
      safe("f1", "safe-a", "2024-04-01", "inv-a", "200000", "PRE_MONEY", "3800000"),
      safe("f2", "safe-b", "2024-05-01", "inv-b", "800000", "POST_MONEY", "8000000")]
write("yc-example-2", {
  "Manifest.ocf.json": manifest("YC Example Co", "2024-06-30", ["stakeholders", "classes", "plans", "tx"]),
  "Stakeholders.ocf.json": {"file_type": "OCF_STAKEHOLDERS_FILE", "items": stake},
  "StockClasses.ocf.json": {"file_type": "OCF_STOCK_CLASSES_FILE", "items": [cls("common", "Common Stock", "COMMON", "1", "CS-")]},
  "StockPlans.ocf.json": {"file_type": "OCF_STOCK_PLANS_FILE", "items": [{"object_type": "STOCK_PLAN", "id": "plan", "plan_name": "2024 Stock Plan", "initial_shares_reserved": "750000", "stock_class_ids": ["common"]}]},
  "Transactions.ocf.json": {"file_type": "OCF_TRANSACTIONS_FILE", "items": tx},
})

# 2. A seed-to-Series-A company: preferred with terms, transfers, repurchases, exercises, returns to pool,
#    SAFEs, and the instruments FounderKit does not model (a warrant, a note, a SAR).
stake = [person("ada", "Ada Lovelace", ["FOUNDER"]), person("grace", "Grace Hopper", ["FOUNDER", "EMPLOYEE"]),
         person("nw", "Northwind Ventures", ["INVESTOR"], "INSTITUTION"), person("angel", "Seed Angel", ["INVESTOR"]),
         person("early", "Early Angel", ["INVESTOR"]), person("alan", "Alan Turing", ["EMPLOYEE"]), person("kat", "Katherine Johnson", ["EX_EMPLOYEE"]),
         person("bank", "Venture Bank", ["OTHER"], "INSTITUTION"), person("lender", "Note Lender", ["INVESTOR"]), person("sf", "SAFE Fund", ["INVESTOR"], "INSTITUTION"),
         person("idle", "Idle Person", ["ADVISOR"])]
classes = [cls("common", "Common Stock", "COMMON", "1", "CS-"),
           cls("seed", "Series Seed Preferred", "PREFERRED", "2", "SS-", liquidation_preference_multiple="1", participation_cap_multiple="3",
               price_per_share=money("1.00"), conversion_rights=ratio_right("1", "1", "1.00")),
           cls("a", "Series A Preferred", "PREFERRED", "3", "SA-", liquidation_preference_multiple="1", price_per_share=money("4.00"),
               conversion_rights=ratio_right("1", "1", "4.00"))]
tx = [
  stock("t-ada", "cs-1", "2024-01-02", "ada", "common", "4000000", "0.0001", issuance_type="FOUNDERS_STOCK"),
  stock("t-grace", "cs-2", "2024-01-02", "grace", "common", "4000000", "0.0001", issuance_type="FOUNDERS_STOCK"),
  # Grace transfers 500,000 to Ada: the transfer comes before the issuances it creates, as exporters often write it.
  {"object_type": "TX_STOCK_TRANSFER", "id": "t-transfer", "security_id": "cs-2", "date": "2024-08-01", "quantity": "500000",
   "resulting_security_ids": ["cs-3"], "balance_security_id": "cs-4"},
  stock("t-ada2", "cs-3", "2024-08-01", "ada", "common", "500000", "0.0001"),
  stock("t-grace2", "cs-4", "2024-08-01", "grace", "common", "3500000", "0.0001"),
  # An issuance made by mistake and retracted.
  stock("t-oops", "cs-5", "2024-02-01", "idle", "common", "1000", "0.0001"),
  {"object_type": "TX_STOCK_RETRACTION", "id": "t-oops-r", "security_id": "cs-5", "date": "2024-02-02", "reason_text": "Issued in error"},
  # Katherine: an RSA from the plan, 60,000 unvested shares repurchased when she left, returned to the pool.
  stock("t-rsa", "cs-6", "2024-02-01", "kat", "common", "100000", "0.10", issuance_type="RSA", stock_plan_id="plan"),
  {"object_type": "TX_STOCK_REPURCHASE", "id": "t-rep", "security_id": "cs-6", "date": "2025-03-01", "quantity": "60000", "price": money("0.10"), "balance_security_id": "cs-7"},
  stock("t-rsa-bal", "cs-7", "2025-03-01", "kat", "common", "40000", "0.10", issuance_type="RSA", stock_plan_id="plan"),
  {"object_type": "TX_STOCK_PLAN_RETURN_TO_POOL", "id": "t-ret1", "security_id": "cs-6", "stock_plan_id": "plan", "date": "2025-03-02", "quantity": "60000", "reason_text": "Repurchased unvested shares"},
  # Options, an RSU and a SAR.
  award("t-op-alan", "op-1", "2024-03-01", "alan", "300000", "OPTION_ISO"),
  {"object_type": "TX_VESTING_START", "id": "t-vs", "security_id": "op-1", "date": "2024-03-01", "vesting_condition_id": "start"},
  {"object_type": "TX_EQUITY_COMPENSATION_EXERCISE", "id": "t-ex", "security_id": "op-1", "date": "2025-04-01", "quantity": "50000", "resulting_security_ids": ["cs-8"]},
  stock("t-ex-stock", "cs-8", "2025-04-01", "alan", "common", "50000", "0.10", stock_plan_id="plan"),
  award("t-rsu", "rsu-1", "2024-09-01", "alan", "10000", "RSU"),
  award("t-op-kat", "op-2", "2024-03-01", "kat", "200000", "OPTION_NSO"),
  {"object_type": "TX_EQUITY_COMPENSATION_CANCELLATION", "id": "t-op-kat-c", "security_id": "op-2", "date": "2025-03-01", "quantity": "80000", "balance_security_id": "op-3", "reason_text": "Unvested options forfeited"},
  award("t-op-kat-b", "op-3", "2025-03-01", "kat", "120000", "OPTION_NSO"),
  {"object_type": "TX_STOCK_PLAN_RETURN_TO_POOL", "id": "t-ret2", "security_id": "op-2", "stock_plan_id": "plan", "date": "2025-03-02", "quantity": "80000", "reason_text": "Forfeited options"},
  award("t-sar", "sar-1", "2024-10-01", "kat", "5000", "SSAR"),
  {"object_type": "TX_STOCK_PLAN_POOL_ADJUSTMENT", "id": "t-pool", "stock_plan_id": "plan", "date": "2025-01-15", "shares_reserved": "1500000"},
  # Seed: priced preferred.
  stock("t-seed-nw", "ss-1", "2024-06-01", "nw", "seed", "2000000", "1.00"),
  stock("t-seed-angel", "ss-2", "2024-06-01", "angel", "seed", "250000", "1.00"),
  # Series A, then a ratio adjustment after a down-round protection kicked in (1 -> 1.25).
  stock("t-a-nw", "sa-1", "2025-06-01", "nw", "a", "1000000", "4.00"),
  {"object_type": "TX_CONVERTIBLE_CONVERSION", "id": "t-early-conv", "security_id": "safe-1", "date": "2025-06-01", "trigger_id": "safe-1.T1",
   "reason_text": "Converted in the Series A", "resulting_security_ids": ["sa-2"]},
  stock("t-a-early", "sa-2", "2025-06-01", "early", "a", "78125", "3.20"),
  {"object_type": "TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT", "id": "t-ratio", "stock_class_id": "a", "date": "2025-11-01",
   "new_ratio_conversion_mechanism": {"type": "RATIO_CONVERSION", "conversion_price": money("3.20"), "ratio": {"numerator": "1.25", "denominator": "1"}, "rounding_type": "NORMAL"}},
  # SAFEs: one converted in the A (above), two outstanding.
  safe("t-safe-early", "safe-1", "2024-04-01", "early", "250000", "POST_MONEY", "10000000", "0.2"),
  safe("t-safe-sf", "safe-2", "2025-09-01", "sf", "500000", "POST_MONEY", "20000000", "0.2"),
  safe("t-safe-angel", "safe-3", "2025-10-01", "angel", "100000", "PRE_MONEY", "10000000"),
  # Not modelled: a warrant and a convertible note.
  {"object_type": "TX_WARRANT_ISSUANCE", "id": "t-warrant", "security_id": "w-1", "custom_id": "W-1", "date": "2025-07-01", "stakeholder_id": "bank",
   "quantity": "50000", "exercise_price": money("4.00"), "purchase_price": money("0"), "security_law_exemptions": [],
   "exercise_triggers": [{"trigger_id": "w-1.T1", "type": "ELECTIVE_AT_WILL", "conversion_right": {"type": "WARRANT_CONVERSION_RIGHT",
     "conversion_mechanism": {"type": "FIXED_AMOUNT_CONVERSION", "converts_to_quantity": "50000"}, "converts_to_stock_class_id": "common"}}]},
  {"object_type": "TX_CONVERTIBLE_ISSUANCE", "id": "t-note", "security_id": "note-1", "custom_id": "N-1", "date": "2025-08-01", "stakeholder_id": "lender",
   "convertible_type": "NOTE", "investment_amount": money("150000"), "seniority": 1, "security_law_exemptions": [],
   "conversion_triggers": [{"trigger_id": "note-1.T1", "type": "AUTOMATIC_ON_DATE", "trigger_date": "2027-08-01",
     "conversion_right": {"type": "CONVERTIBLE_CONVERSION_RIGHT", "converts_to_future_round": True, "conversion_mechanism": {"type": "CONVERTIBLE_NOTE_CONVERSION",
       "interest_rates": [{"rate": "0.06", "accrual_start_date": "2025-08-01"}], "day_count_convention": "ACTUAL_365", "interest_payout": "DEFERRED",
       "interest_accrual_period": "DAILY", "compounding_type": "SIMPLE"}}}]},
]
write("seed-to-a", {
  "Manifest.ocf.json": manifest("Analytical Engines, Inc.", "2025-12-01", ["stakeholders", "classes", "plans", "tx"]),
  "Stakeholders.ocf.json": {"file_type": "OCF_STAKEHOLDERS_FILE", "items": stake},
  "StockClasses.ocf.json": {"file_type": "OCF_STOCK_CLASSES_FILE", "items": classes},
  "StockPlans.ocf.json": {"file_type": "OCF_STOCK_PLANS_FILE", "items": [{"object_type": "STOCK_PLAN", "id": "plan", "plan_name": "2024 Equity Incentive Plan", "initial_shares_reserved": "1000000", "default_cancellation_behavior": "RETURN_TO_POOL", "stock_class_ids": ["common"]}]},
  "Transactions.ocf.json": {"file_type": "OCF_TRANSACTIONS_FILE", "items": tx},
})
