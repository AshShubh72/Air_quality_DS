"""
Air Quality ML Pipeline
Trains all models and exports all data as JSON files for the pure HTML/CSS/JS frontend.
Run once: python train_export.py
"""

import pandas as pd
import numpy as np
import json, os, warnings
warnings.filterwarnings('ignore')

from sklearn.model_selection import train_test_split
from sklearn.preprocessing import LabelEncoder, StandardScaler, PolynomialFeatures
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.tree import DecisionTreeClassifier
from sklearn.naive_bayes import GaussianNB
from sklearn.neighbors import KNeighborsClassifier
from sklearn.svm import SVC
from sklearn.cluster import KMeans, AgglomerativeClustering
from sklearn.metrics import (mean_absolute_error, mean_squared_error, r2_score,
                             precision_score, recall_score, f1_score,
                             accuracy_score, confusion_matrix)
import statsmodels.api as sm

OUT = "data"
os.makedirs(OUT, exist_ok=True)

def save(name, obj):
    with open(f"{OUT}/{name}.json", "w") as f:
        json.dump(obj, f, indent=2, default=str)
    print(f"  Saved {name}.json")

# ── Load & clean ────────────────────────────────────────────────────
print("Loading data...")
df = pd.read_excel("airpollution.xlsx")
df = df.dropna(subset=["POLLUTANT_AVG", "POLLUTANT_MIN", "POLLUTANT_MAX"])
df["LAST_UPDATE"] = df["LAST_UPDATE"].astype(str)
print(f"  Rows: {len(df)}")

# AQI label from POLLUTANT_AVG (India CPCB standard)
def aqi_label(v):
    if v <= 30:   return "Good"
    if v <= 60:   return "Satisfactory"
    if v <= 90:   return "Moderate"
    if v <= 120:  return "Poor"
    if v <= 250:  return "Very Poor"
    return "Severe"

df["AQI_Category"] = df["POLLUTANT_AVG"].apply(aqi_label)

# Encoders
le_pol = LabelEncoder().fit(df["POLLUTANT_ID"])
df["pol_enc"] = le_pol.transform(df["POLLUTANT_ID"])

# ── EDA Data ────────────────────────────────────────────────────────
print("\nExporting EDA data...")

summary = {
    "total_records": int(len(df)),
    "total_states":  int(df["state"].nunique()),
    "total_cities":  int(df["city"].nunique()),
    "total_pollutants": int(df["POLLUTANT_ID"].nunique()),
    "total_stations": int(df["STATION"].nunique()),
    "avg_pm25": round(float(df[df.POLLUTANT_ID=="PM2.5"]["POLLUTANT_AVG"].mean()), 2),
    "max_pm25": round(float(df[df.POLLUTANT_ID=="PM2.5"]["POLLUTANT_AVG"].max()), 2),
    "last_update": str(df["LAST_UPDATE"].max())
}
save("summary", summary)

pol_stats = (df.groupby("POLLUTANT_ID")["POLLUTANT_AVG"]
               .agg(["mean","median","std","min","max","count"])
               .round(2).reset_index()
               .rename(columns={"POLLUTANT_ID":"pollutant"})
               .to_dict(orient="records"))
save("pollutant_stats", pol_stats)

pm25 = df[df.POLLUTANT_ID=="PM2.5"]
state_avg = (pm25.groupby("state")["POLLUTANT_AVG"].mean()
               .sort_values(ascending=False).head(15).round(2)
               .reset_index().rename(columns={"state":"state","POLLUTANT_AVG":"avg_pm25"})
               .to_dict(orient="records"))
save("state_pm25", state_avg)

city_avg = (pm25.groupby(["city","state"])["POLLUTANT_AVG"].mean()
              .sort_values(ascending=False).head(10).round(2)
              .reset_index().rename(columns={"POLLUTANT_AVG":"avg_pm25"})
              .to_dict(orient="records"))
save("city_pm25", city_avg)

cat_dist = df["AQI_Category"].value_counts().to_dict()
save("category_dist", cat_dist)

prev_cols = ["country","state","city","STATION","POLLUTANT_ID","POLLUTANT_MIN","POLLUTANT_MAX","POLLUTANT_AVG","AQI_Category"]
save("preview", df[prev_cols].head(80).fillna("N/A").to_dict(orient="records"))

# State & cities for dropdowns
sc = {"states": sorted(df["state"].unique().tolist()),
      "cities_by_state": {s: sorted(df[df.state==s]["city"].unique().tolist())
                          for s in df["state"].unique()}}
save("states_cities", sc)

# Pollutant avg per state (heatmap data)
pol_state = (df.groupby(["state","POLLUTANT_ID"])["POLLUTANT_AVG"]
               .mean().round(2).reset_index()
               .rename(columns={"POLLUTANT_ID":"pollutant","POLLUTANT_AVG":"avg"})
               .to_dict(orient="records"))
save("pollutant_by_state", pol_state)

# ── Regression ──────────────────────────────────────────────────────
print("\nTraining regression models...")

reg_X_cols = ["POLLUTANT_MIN","POLLUTANT_MAX","LATITUDE","LONGITUDE","pol_enc"]
X = df[reg_X_cols].values
y = df["POLLUTANT_AVG"].values
Xtr,Xte,ytr,yte = train_test_split(X,y,test_size=0.2,random_state=42)

sc_r = StandardScaler().fit(Xtr)
Xtr_s, Xte_s = sc_r.transform(Xtr), sc_r.transform(Xte)

metrics = {}

# Simple LR
slr = LinearRegression().fit(Xtr[:,[0]], ytr)
yp = slr.predict(Xte[:,[0]])
metrics["Simple Linear Regression"] = {"type":"regression",
    "MAE": round(mean_absolute_error(yte,yp),3),
    "RMSE": round(np.sqrt(mean_squared_error(yte,yp)),3),
    "R2": round(r2_score(yte,yp),4)}
slr_coef = {"intercept": float(slr.intercept_), "coef": float(slr.coef_[0]),
            "scale_mean": float(sc_r.mean_[0]), "scale_std": float(sc_r.scale_[0])}

# Multiple LR
mlr = LinearRegression().fit(Xtr_s, ytr)
yp = mlr.predict(Xte_s)
metrics["Multiple Linear Regression"] = {"type":"regression",
    "MAE": round(mean_absolute_error(yte,yp),3),
    "RMSE": round(np.sqrt(mean_squared_error(yte,yp)),3),
    "R2": round(r2_score(yte,yp),4)}
mlr_coef = {"intercept": float(mlr.intercept_), "coefs": mlr.coef_.tolist(),
            "feature_names": reg_X_cols,
            "scale_mean": sc_r.mean_.tolist(), "scale_std": sc_r.scale_.tolist()}

# Polynomial LR (degree 2 on MIN,MAX)
poly = PolynomialFeatures(degree=2, include_bias=False)
Xtr_p = poly.fit_transform(Xtr[:,:2])
Xte_p = poly.transform(Xte[:,:2])
plr = LinearRegression().fit(Xtr_p, ytr)
yp = plr.predict(Xte_p)
metrics["Polynomial Regression"] = {"type":"regression",
    "MAE": round(mean_absolute_error(yte,yp),3),
    "RMSE": round(np.sqrt(mean_squared_error(yte,yp)),3),
    "R2": round(r2_score(yte,yp),4)}
poly_coef = {"intercept": float(plr.intercept_), "coefs": plr.coef_.tolist(),
             "powers": poly.powers_.tolist()}

# OLS
Xtr_ols = sm.add_constant(Xtr_s)
Xte_ols = sm.add_constant(Xte_s)
ols = sm.OLS(ytr, Xtr_ols).fit()
yp  = ols.predict(Xte_ols)
metrics["OLS Regression"] = {"type":"regression",
    "MAE": round(mean_absolute_error(yte,yp),3),
    "RMSE": round(np.sqrt(mean_squared_error(yte,yp)),3),
    "R2": round(r2_score(yte,yp),4)}
ols_info = {"params": ols.params.tolist(), "pvalues": ols.pvalues.tolist(),
            "rsquared": round(ols.rsquared,4), "rsquared_adj": round(ols.rsquared_adj,4),
            "aic": round(ols.aic,2), "bic": round(ols.bic,2)}

save("regression_coefs", {"simple_lr": slr_coef, "multiple_lr": mlr_coef,
                           "poly": poly_coef, "ols": ols_info})

# ── Classification ──────────────────────────────────────────────────
print("Training classification models...")

le_aqi = LabelEncoder().fit(df["AQI_Category"])
Xc = df[reg_X_cols].values
yc = le_aqi.transform(df["AQI_Category"])
Xctr,Xcte,yctr,ycte = train_test_split(Xc,yc,test_size=0.2,random_state=42,stratify=yc)
sc_c = StandardScaler().fit(Xctr)
Xctr_s, Xcte_s = sc_c.transform(Xctr), sc_c.transform(Xcte)

def cls_metrics(model, Xte_in, yte_in, name):
    yp = model.predict(Xte_in)
    cm = confusion_matrix(yte_in, yp).tolist()
    return {"type":"classification",
            "Accuracy": round(accuracy_score(yte_in,yp),4),
            "Precision": round(precision_score(yte_in,yp,average="weighted",zero_division=0),4),
            "Recall":    round(recall_score(yte_in,yp,average="weighted",zero_division=0),4),
            "F1_Score":  round(f1_score(yte_in,yp,average="weighted",zero_division=0),4),
            "confusion_matrix": cm,
            "classes": le_aqi.classes_.tolist()}

models_cls = {
    "Logistic Regression": LogisticRegression(max_iter=1000,random_state=42).fit(Xctr_s,yctr),
    "Naive Bayes":         GaussianNB().fit(Xctr_s, yctr),
    "KNN":                 KNeighborsClassifier(n_neighbors=5).fit(Xctr_s, yctr),
    "SVM":                 SVC(kernel="rbf",random_state=42,probability=True).fit(Xctr_s, yctr),
    "Decision Tree":       DecisionTreeClassifier(max_depth=10,random_state=42).fit(Xctr,yctr),
}

for mname, mdl in models_cls.items():
    Xin = Xcte if mname == "Decision Tree" else Xcte_s
    metrics[mname] = cls_metrics(mdl, Xin, ycte, mname)

# Save scaler params for JS-side prediction
cls_scaler_params = {"mean": sc_c.mean_.tolist(), "std": sc_c.scale_.tolist()}
reg_scaler_params  = {"mean": sc_r.mean_.tolist(), "std": sc_r.scale_.tolist()}

# Save LR classification coefficients for JS prediction
lr_cls_coef = {"intercept": models_cls["Logistic Regression"].intercept_.tolist(),
               "coef": models_cls["Logistic Regression"].coef_.tolist(),
               "classes": le_aqi.classes_.tolist()}
save("lr_cls_coef", lr_cls_coef)
save("cls_scaler",  cls_scaler_params)
save("reg_scaler",  reg_scaler_params)
save("mlr_coef",    mlr_coef)

# ── Clustering ──────────────────────────────────────────────────────
print("Training clustering models...")

cl_cols = ["LATITUDE","LONGITUDE","POLLUTANT_AVG"]
dfc = df[cl_cols + ["city","state","POLLUTANT_ID"]].dropna().copy()
sc_cl = StandardScaler()
Xcl = sc_cl.fit_transform(dfc[cl_cols])

km = KMeans(n_clusters=3, random_state=42, n_init=10).fit(Xcl)
hac = AgglomerativeClustering(n_clusters=3).fit(Xcl)
dfc["kmeans"] = km.labels_
dfc["hac"]    = hac.labels_

metrics["K-Means"] = {"type":"clustering","k":3,"inertia":round(float(km.inertia_),2)}
metrics["Hierarchical"] = {"type":"clustering","k":3}

cluster_out = dfc[["city","state","LATITUDE","LONGITUDE","POLLUTANT_AVG","POLLUTANT_ID","kmeans","hac"]].copy()
cluster_out = cluster_out.rename(columns={"LATITUDE":"lat","LONGITUDE":"lon","POLLUTANT_AVG":"avg","POLLUTANT_ID":"pollutant"})
cluster_out["kmeans"] = cluster_out["kmeans"].astype(int)
cluster_out["hac"]    = cluster_out["hac"].astype(int)
save("clusters", cluster_out.to_dict(orient="records"))

# ── Trend data for sparklines ────────────────────────────────────────
df2 = pd.read_excel("airpollution.xlsx").dropna(subset=["POLLUTANT_AVG"])
df2["date"] = pd.to_datetime(df2["LAST_UPDATE"]).dt.date.astype(str)
trend = (df2.groupby(["date","POLLUTANT_ID"])["POLLUTANT_AVG"]
           .mean().round(2).reset_index()
           .rename(columns={"POLLUTANT_ID":"pollutant","POLLUTANT_AVG":"avg"})
           .to_dict(orient="records"))
save("trend", trend)

# ── Save all metrics ─────────────────────────────────────────────────
save("metrics", metrics)

# ── Save pollutant encoder classes ───────────────────────────────────
save("pollutant_classes", {"classes": le_pol.classes_.tolist(),
                            "aqi_classes": le_aqi.classes_.tolist()})

print("\n✅  All done! JSON files saved to ./data/")
for f in sorted(os.listdir(OUT)):
    size = os.path.getsize(f"{OUT}/{f}")
    print(f"   {f:35s} {size:>7,} bytes")
