(() => {
  const $ = id => document.getElementById(id);
  const client = () => window.linkamSupabase;
  let selectedLogo = null;
  let currentApplication = null;

  const setNotice = (id, message, kind = "") => {
    const el = $(id);
    if (!el) return;
    el.textContent = message;
    el.className = "notice" + (kind ? " " + kind : "");
  };
  const splitList = value => value.split(/[\n,;]/).map(x => x.trim()).filter(Boolean);
  const normalizeName = value => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  const businessNameFromUser = user => String(user?.user_metadata?.business_name || "").trim();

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
      setNotice("authStatus", "Sign in or create an account to continue.");
    }
  }

  function lockApplicationForm(locked) {
    $("partnerForm").querySelectorAll("input,textarea,button").forEach(el => {
      if (el.id !== "logoFile" || locked) el.disabled = locked;
    });
    $("submitApplicationBtn").disabled = locked;
  }

  async function showSignedIn(user) {
    const businessName = businessNameFromUser(user);
    $("authFields").hidden = true;
    $("signedInPanel").hidden = false;
    $("signedInBusiness").textContent = businessName || "Delivery partner";
    $("businessNameDisplay").textContent = businessName || "Your registered business";
    $("applicationPanel").hidden = false;
    setNotice("authStatus", "Your LinkAm delivery partner account is connected.", "success");

    const { data, error } = await client()
      .from("delivery_partner_applications")
      .select("id,business_name,contact_name,phone,website,description,service_types,vehicle_types,coverage_areas,logo_url,status,admin_note,approval_popup_seen_at")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) {
      setNotice("applicationStatus", "Could not check your application: " + error.message, "error");
      return;
    }
    currentApplication = data || null;
    if (!data) {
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

    if (data.status === "approved" && !data.approval_popup_seen_at) showApprovalPopup();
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
    let logoUrl = null;
    try {
      logoUrl = await uploadLogo(user.id);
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

  document.addEventListener("DOMContentLoaded", () => {
    $("signInBtn").addEventListener("click", signIn);
    $("signUpBtn").addEventListener("click", signUp);
    $("signOutBtn").addEventListener("click", async () => {
      await client().auth.signOut();
      currentApplication = null;
      $("partnerForm").reset();
      await refreshSession();
    });
    $("partnerForm").addEventListener("submit", submitApplication);
    $("closeApprovalModal").addEventListener("click", closeApprovalPopup);
    $("logoFile").addEventListener("change", event => {
      const file = event.target.files?.[0] || null;
      selectedLogo = file;
      if (!file) {
        $("logoPreview").hidden = true;
        return;
      }
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
        selectedLogo = null;
        event.target.value = "";
        setNotice("applicationStatus", "Choose a PNG, JPG or WebP logo no larger than 2 MB.", "error");
        return;
      }
      $("logoPreviewImage").src = URL.createObjectURL(file);
      $("logoPreview").hidden = false;
    });
    $("removeLogoBtn").addEventListener("click", () => {
      selectedLogo = null;
      $("logoFile").value = "";
      $("logoPreview").hidden = true;
    });
    refreshSession();
  });
})();
