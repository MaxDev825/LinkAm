(() => {
  const $ = id => document.getElementById(id);
  const client = () => window.linkamSupabase;
  let selectedLogo = null;
  let currentApplication = null;
  let currentUser = null;

  const setNotice = (id, message, kind = "") => {
    const el = $(id);
    if (!el) return;
    el.textContent = message;
    el.className = "notice" + (kind ? " " + kind : "");
  };
  const splitList = value => value.split(/[\n,;]/).map(x => x.trim()).filter(Boolean);
  const businessNameFromUser = user => String(user?.user_metadata?.business_name || "").trim();
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));

  async function callPartnerAuth(action) {
    if (!client()) throw new Error(window.linkamSupabaseError || "Supabase is unavailable.");
    const businessName = $("businessLoginName").value.trim();
    const password = $("password").value;
    if (businessName.length < 2) throw new Error("Enter your registered business name.");
    if (!password) throw new Error("Enter your password.");
    if (action === "signup" && password.length < 10) throw new Error("Choose a password with at least 10 characters.");

    const { data, error } = await client().functions.invoke("delivery-partner-auth", {
      body: { action, businessName, password }
    });
    if (error) throw new Error(data?.error || error.message || "Authentication failed.");
    if (data?.error) throw new Error(data.error);
    if (!data?.session?.access_token || !data?.session?.refresh_token) {
      throw new Error("The authentication service did not return a valid session. Please try again.");
    }
    const { error: sessionError } = await client().auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token
    });
    if (sessionError) throw sessionError;
  }

  async function refreshSession() {
    if (!client()) {
      setNotice("authStatus", window.linkamSupabaseError || "LinkAm could not connect to Supabase.", "error");
      return;
    }
    const { data, error } = await client().auth.getSession();
    if (error) setNotice("authStatus", error.message, "error");
    if (data?.session) await showSignedIn(data.session.user);
    else {
      $("authFields").hidden = false;
      $("signedInPanel").hidden = true;
      $("applicationPanel").hidden = true;
      $("partnerDashboard").hidden = true;
      setNotice("authStatus", "Sign in or create an account to continue.");
    }
  }

  function lockApplicationForm(locked) {
    $("partnerForm").querySelectorAll("input,textarea,button").forEach(el => {
      el.disabled = locked;
    });
    $("submitApplicationBtn").disabled = locked;
  }

  function fillSettings(data) {
    $("settingsContactName").value = data.contact_name || "";
    $("settingsPhone").value = data.phone || "";
    $("settingsWebsite").value = data.website || "";
    $("settingsServiceTypes").value = (data.service_types || []).join(", ");
    $("settingsVehicleTypes").value = (data.vehicle_types || []).join(", ");
    $("settingsCoverageAreas").value = (data.coverage_areas || []).join(", ");
    $("settingsDescription").value = data.description || "";
    if (data.logo_url) {
      $("settingsLogoPreviewImage").src = data.logo_url;
      $("settingsLogoPreview").hidden = false;
    } else {
      $("settingsLogoPreview").hidden = true;
    }
  }

  function renderBusinessSummary(data) {
    const items = [
      ["Contact person", data.contact_name],
      ["Business phone", data.phone],
      ["Website", data.website],
      ["Delivery services", (data.service_types || []).join(", ")],
      ["Vehicles", (data.vehicle_types || []).join(", ") || "Not specified"],
      ["Coverage areas", (data.coverage_areas || []).join(", ")]
    ];
    $("homeBusinessSummary").innerHTML = items.map(([label, value]) =>
      `<div class="profile-summary-item"><span>${escapeHTML(label)}</span><strong>${escapeHTML(value || "Not provided")}</strong></div>`
    ).join("");
  }

  function openPartnerView(view) {
    const views = {
      home: "partnerHomeView",
      analytics: "partnerAnalyticsView",
      settings: "partnerSettingsView"
    };
    Object.entries(views).forEach(([key, id]) => {
      $(id).hidden = key !== view;
    });
    document.querySelectorAll("[data-partner-view]").forEach(button => {
      if (button.classList.contains("partner-nav-btn")) {
        button.classList.toggle("active", button.dataset.partnerView === view);
      }
    });
    if (view === "analytics") loadPartnerAnalytics();
    if (view === "settings" && currentApplication) fillSettings(currentApplication);
  }

  async function loadPartnerAnalytics() {
    if (!currentApplication) return;
    $("analyticsStatus").textContent = "Loading your store connections...";
    try {
      const { data: company, error: companyError } = await client()
        .from("delivery_companies")
        .select("id,name")
        .eq("partner_application_id", currentApplication.id)
        .maybeSingle();
      if (companyError) throw companyError;
      if (!company) throw new Error("Your active delivery directory listing could not be found.");

      const { data: connections, error: connectionError } = await client()
        .from("store_delivery_services")
        .select("store_id,created_at")
        .eq("delivery_company_id", company.id)
        .eq("is_active", true);
      if (connectionError) throw connectionError;

      const rows = connections || [];
      const storeCount = new Set(rows.map(row => row.store_id)).size;
      $("homeStoreCount").textContent = String(storeCount);
      $("analyticsStoreCount").textContent = String(storeCount);

      const now = new Date();
      const months = [];
      for (let offset = 5; offset >= 0; offset--) {
        const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
        months.push({
          key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`,
          label: date.toLocaleDateString("en-NG", { month: "short" }),
          stores: new Set()
        });
      }
      rows.forEach(row => {
        const date = new Date(row.created_at);
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
        const month = months.find(item => item.key === key);
        if (month) month.stores.add(row.store_id);
      });
      const values = months.map(month => month.stores.size);
      const max = Math.max(1, ...values);
      $("partnerConnectionsChart").innerHTML = months.map((month, index) => {
        const value = values[index];
        const height = value ? Math.max(7, Math.round((value / max) * 105)) : 4;
        return `<div class="chart-column"><span class="chart-value">${value}</span><div class="chart-bar-wrap"><div class="chart-bar" style="height:${height}px" title="${value} new store connection(s)"></div></div><span class="chart-month">${escapeHTML(month.label)}</span></div>`;
      }).join("");
      $("analyticsStatus").textContent = "Counts include active delivery services connected to published LinkAm stores. Monthly bars count distinct stores by service setup date.";
    } catch (error) {
      console.error("Could not load partner analytics:", error);
      $("analyticsStatus").textContent = "Could not load analytics: " + (error.message || "Unknown error");
    }
  }

  async function showSignedIn(user) {
    currentUser = user;
    const businessName = businessNameFromUser(user);
    $("authFields").hidden = true;
    $("signedInPanel").hidden = false;
    $("signedInBusiness").textContent = businessName || "Delivery partner";
    $("businessNameDisplay").textContent = businessName || "Your registered business";
    setNotice("authStatus", "Your LinkAm delivery partner account is connected.", "success");

    const { data, error } = await client()
      .from("delivery_partner_applications")
      .select("id,business_name,contact_name,phone,website,description,service_types,vehicle_types,coverage_areas,logo_url,status,admin_note,approval_popup_seen_at")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) {
      $("applicationPanel").hidden = false;
      $("partnerDashboard").hidden = true;
      setNotice("applicationStatus", "Could not check your application: " + error.message, "error");
      return;
    }
    currentApplication = data || null;
    if (!data) {
      $("partnerDashboard").hidden = true;
      $("applicationPanel").hidden = false;
      $("partnerForm").reset();
      selectedLogo = null;
      $("logoPreview").hidden = true;
      lockApplicationForm(false);
      setNotice("applicationStatus", "No application submitted yet. Complete the form below.");
      return;
    }

    $("contactName").value = data.contact_name || "";
    $("phone").value = data.phone || "";
    $("website").value = data.website || "";
    $("serviceTypes").value = (data.service_types || []).join(", ");
    $("vehicleTypes").value = (data.vehicle_types || []).join(", ");
    $("coverageAreas").value = (data.coverage_areas || []).join(", ");
    $("description").value = data.description || "";
    if (data.logo_url) {
      $("logoPreviewImage").src = data.logo_url;
      $("logoPreview").hidden = false;
    }
    lockApplicationForm(true);

    const notes = data.admin_note ? " Admin note: " + data.admin_note : "";
    const messages = {
      pending: "Your application has been submitted and is awaiting review.",
      approved: "Your application has been approved. Your business is now in the LinkAm delivery directory.",
      rejected: "Your application was not approved." + notes,
      suspended: "Your partner listing is currently suspended." + notes
    };
    setNotice("applicationStatus", (messages[data.status] || "Application status: " + data.status) + notes,
      data.status === "approved" ? "success" : data.status === "rejected" || data.status === "suspended" ? "error" : "");

    if (data.status === "approved") {
      $("applicationPanel").hidden = true;
      $("partnerDashboard").hidden = false;
      $("dashboardWelcome").textContent = data.business_name || businessName || "Your delivery business";
      renderBusinessSummary(data);
      fillSettings(data);
      openPartnerView("home");
      await loadPartnerAnalytics();
      if (!data.approval_popup_seen_at) showApprovalPopup();
    } else {
      $("applicationPanel").hidden = false;
      $("partnerDashboard").hidden = true;
    }
  }

  function showApprovalPopup() {
    $("approvalModal").hidden = false;
    $("closeApprovalModal").focus();
  }

  async function closeApprovalPopup() {
    $("closeApprovalModal").disabled = true;
    try {
      const { error } = await client().rpc("acknowledge_delivery_partner_approval");
      if (error) throw error;
      $("approvalModal").hidden = true;
    } catch (error) {
      setNotice("applicationStatus", "Your business is approved. We could not save the notification status yet; it may appear again next time. " + (error.message || ""), "error");
      $("approvalModal").hidden = true;
    } finally {
      $("closeApprovalModal").disabled = false;
    }
  }

  async function signIn() {
    const button = $("signInBtn");
    button.disabled = true;
    setNotice("authStatus", "Signing in...");
    try {
      await callPartnerAuth("signin");
      $("password").value = "";
      await refreshSession();
    } catch (error) {
      setNotice("authStatus", error.message || "Could not sign in.", "error");
    } finally {
      button.disabled = false;
    }
  }

  async function signUp() {
    const button = $("signUpBtn");
    button.disabled = true;
    setNotice("authStatus", "Creating your delivery partner account...");
    try {
      await callPartnerAuth("signup");
      $("password").value = "";
      await refreshSession();
    } catch (error) {
      setNotice("authStatus", error.message || "Could not create your account.", "error");
    } finally {
      button.disabled = false;
    }
  }

  async function uploadLogo(userId) {
    if (!selectedLogo) return currentApplication?.logo_url || null;
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(selectedLogo.type)) throw new Error("Upload a PNG, JPG or WebP logo.");
    if (selectedLogo.size > 2 * 1024 * 1024) throw new Error("Your logo must be 2 MB or smaller.");
    const extension = selectedLogo.type === "image/png" ? "png" : selectedLogo.type === "image/webp" ? "webp" : "jpg";
    const path = `${userId}/${Date.now()}-${crypto.randomUUID()}.${extension}`;
    const { error } = await client().storage.from("delivery-partner-logos").upload(path, selectedLogo, {
      cacheControl: "3600", upsert: false, contentType: selectedLogo.type
    });
    if (error) throw error;
    const { data } = client().storage.from("delivery-partner-logos").getPublicUrl(path);
    return data.publicUrl;
  }

  async function submitApplication(event) {
    event.preventDefault();
    const { data: userData, error: userError } = await client().auth.getUser();
    const user = userData?.user;
    if (userError || !user) return setNotice("applicationStatus", "Please sign in again before submitting.", "error");
    const businessName = businessNameFromUser(user);
    if (!businessName) return setNotice("applicationStatus", "Your account is missing its registered business name. Please sign out and sign in again.", "error");
    const website = $("website").value.trim();
    if (!website) return setNotice("applicationStatus", "Your business website is required.", "error");

    const button = $("submitApplicationBtn");
    button.disabled = true;
    setNotice("applicationStatus", "Submitting your application...");
    try {
      const logoUrl = await uploadLogo(user.id);
      const payload = {
        user_id: user.id,
        business_name: businessName,
        contact_name: $("contactName").value.trim(),
        email: null,
        phone: $("phone").value.trim(),
        website,
        description: $("description").value.trim() || null,
        service_types: splitList($("serviceTypes").value),
        vehicle_types: splitList($("vehicleTypes").value),
        coverage_areas: splitList($("coverageAreas").value),
        logo_url: logoUrl,
        status: "pending"
      };
      const { error } = await client().from("delivery_partner_applications").insert(payload);
      if (error) throw error;
      selectedLogo = null;
      setNotice("applicationStatus", "Application submitted successfully! LinkAm will review it before your business appears in the vendor delivery directory.", "success");
      await showSignedIn(user);
    } catch (error) {
      button.disabled = false;
      setNotice("applicationStatus", error.message || "Your application could not be submitted. Please try again.", "error");
    }
  }

  async function savePartnerSettings(event) {
    event.preventDefault();
    if (!currentUser || !currentApplication) return;
    const button = $("savePartnerSettingsBtn");
    button.disabled = true;
    setNotice("settingsStatus", "Saving your business information...");
    try {
      const logoUrl = await uploadLogo(currentUser.id);
      const { error } = await client().rpc("update_delivery_partner_profile", {
        p_contact_name: $("settingsContactName").value.trim(),
        p_phone: $("settingsPhone").value.trim(),
        p_website: $("settingsWebsite").value.trim(),
        p_description: $("settingsDescription").value.trim() || null,
        p_service_types: splitList($("settingsServiceTypes").value),
        p_vehicle_types: splitList($("settingsVehicleTypes").value),
        p_coverage_areas: splitList($("settingsCoverageAreas").value),
        p_logo_url: logoUrl
      });
      if (error) throw error;
      selectedLogo = null;
      $("settingsLogoFile").value = "";
      setNotice("settingsStatus", "Your delivery partner profile has been updated successfully.", "success");
      await showSignedIn(currentUser);
    } catch (error) {
      setNotice("settingsStatus", error.message || "Could not update your business information.", "error");
    } finally {
      button.disabled = false;
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("signInBtn").addEventListener("click", signIn);
    $("signUpBtn").addEventListener("click", signUp);
    $("signOutBtn").addEventListener("click", async () => {
      await client().auth.signOut();
      currentApplication = null;
      currentUser = null;
      selectedLogo = null;
      $("partnerForm").reset();
      await refreshSession();
    });
    $("partnerForm").addEventListener("submit", submitApplication);
    $("partnerSettingsForm").addEventListener("submit", savePartnerSettings);
    $("closeApprovalModal").addEventListener("click", closeApprovalPopup);
    $("partnerDashboard").addEventListener("click", event => {
      const button = event.target.closest("[data-partner-view]");
      if (button) openPartnerView(button.dataset.partnerView);
    });
    $("logoFile").addEventListener("change", event => {
      const file = event.target.files?.[0] || null;
      selectedLogo = file;
      if (!file) { $("logoPreview").hidden = true; return; }
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
        selectedLogo = null;
        event.target.value = "";
        setNotice("applicationStatus", "Choose a PNG, JPG or WebP logo no larger than 2 MB.", "error");
        return;
      }
      $("logoPreviewImage").src = URL.createObjectURL(file);
      $("logoPreview").hidden = false;
    });
    $("settingsLogoFile").addEventListener("change", event => {
      const file = event.target.files?.[0] || null;
      selectedLogo = file;
      if (!file) return;
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
        selectedLogo = null;
        event.target.value = "";
        setNotice("settingsStatus", "Choose a PNG, JPG or WebP logo no larger than 2 MB.", "error");
        return;
      }
      $("settingsLogoPreviewImage").src = URL.createObjectURL(file);
      $("settingsLogoPreview").hidden = false;
    });
    $("removeLogoBtn").addEventListener("click", () => {
      selectedLogo = null;
      $("logoFile").value = "";
      $("logoPreview").hidden = true;
    });
    refreshSession();
  });
})();
