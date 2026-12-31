import { App } from "@modelcontextprotocol/ext-apps";
import { APP_NAME, APP_VERSION, LIST_TOOL, SET_TOOL, ListOutput, SetOutput, type Skill, type SkillList } from "../shared.js";

const app = new App({ name: APP_NAME, version: APP_VERSION }, {});
const status = document.querySelector<HTMLElement>("#status")!;
const list = document.querySelector<HTMLElement>("#skills")!;
const template = document.querySelector<HTMLTemplateElement>("#skill")!;
const search = document.querySelector<HTMLInputElement>("#search")!;
const scope = document.querySelector<HTMLSelectElement>("#scope")!;
const project = document.querySelector<HTMLSelectElement>("#project")!;
const projectName = document.querySelector<HTMLElement>("#project-name")!;
const refresh = document.querySelector<HTMLButtonElement>("#refresh")!;
const count = document.querySelector<HTMLElement>("#count")!;
const empty = document.querySelector<HTMLElement>("#empty")!;
const projectForm = document.querySelector<HTMLFormElement>("#project-form")!;
const projectPath = document.querySelector<HTMLInputElement>("#project-path")!;
const projectError = document.querySelector<HTMLElement>("#project-error")!;
let selection = "";
let data: SkillList = { skills: [], projects: [], errors: [] };
let connected = false;
let loading = false;
const saving = new Set<string>();

function message(text: string, error = false) {
  status.textContent = text;
  status.classList.toggle("error", error);
}

function theme(context: { theme?: string }) {
  if (context.theme) document.documentElement.dataset.theme = context.theme;
}

async function expand() {
  const context = app.getHostContext();
  if (context?.displayMode !== "fullscreen" && context?.availableDisplayModes?.includes("fullscreen")) {
    try { await app.requestDisplayMode({ mode: "fullscreen" }, { timeout: 10_000 }); } catch { /* Inline remains usable. */ }
  }
}

async function call(name: string, args: Record<string, unknown>) {
  const result = await app.callServerTool({ name, arguments: args }, { timeout: 20_000 });
  if (result.isError) {
    const text = result.content.filter((c) => c.type === "text").map((c) => c.text).join(" ");
    throw new Error(text.replace(/^[A-Z_]+: /, "") || "Operation failed.");
  }
  return result.structuredContent;
}

function updateControls() {
  const busy = !connected || loading || saving.size > 0;
  refresh.disabled = project.disabled = busy;
  for (const control of projectForm.querySelectorAll("input, button")) control.toggleAttribute("disabled", busy);
  list.setAttribute("aria-busy", String(loading));
  for (const control of list.querySelectorAll("input")) control.disabled = !connected || loading;
}

function updateEnablement(row: HTMLElement, skill: Skill) {
  const notice = row.querySelector<HTMLElement>(".enablement")!;
  notice.id = `${row.id}-enablement`;
  notice.hidden = skill.enabled === true;
  const control = row.querySelector("input");
  if (notice.hidden) control?.removeAttribute("aria-describedby");
  else control?.setAttribute("aria-describedby", notice.id);
  notice.querySelector("span")!.textContent = skill.enabled === false
    ? "Disabled in Codex settings"
    : "Codex enablement unknown";
}

async function save(skill: Skill, row: HTMLElement, control: HTMLInputElement) {
  const feedback = row.querySelector<HTMLElement>(".feedback")!;
  saving.add(skill.id);
  updateControls();
  control.setAttribute("aria-disabled", "true");
  feedback.classList.remove("error");
  feedback.textContent = "Saving…";
  try {
    const result = await call(SET_TOOL, { skillId: skill.id, allowed: control.checked, expectedRevision: skill.revision });
    const saved = SetOutput.parse(result);
    Object.assign(skill, saved.skill);
    updateEnablement(row, skill);
    const confirmation = document.createTextNode("Saved on disk");
    feedback.replaceChildren(confirmation);
    setTimeout(() => confirmation.remove(), 3000);
  } catch (error) {
    feedback.textContent = error instanceof Error ? error.message : "Save failed. Refresh and try again.";
    feedback.classList.add("error");
  } finally {
    control.checked = skill.allowImplicitInvocation === true;
    control.removeAttribute("aria-disabled");
    saving.delete(skill.id);
    updateControls();
  }
}

function skillRow(skill: Skill, duplicate: boolean, expanded: boolean) {
  const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  row.id = `skill-${skill.id}`;
  row.classList.toggle("duplicate", duplicate);
  const disclosure = row.querySelector<HTMLButtonElement>(".disclosure")!;
  disclosure.querySelector("span")!.textContent = skill.name;
  function showDetails(open: boolean) {
    row.classList.toggle("expanded", open);
    disclosure.setAttribute("aria-expanded", String(open));
  }
  showDetails(expanded);
  disclosure.addEventListener("click", () => showDetails(!row.classList.contains("expanded")));

  const scopeLabel = skill.scope[0].toUpperCase() + skill.scope.slice(1);
  const editable = skill.editable && skill.allowImplicitInvocation !== null;
  row.querySelector(".meta")!.textContent = editable ? scopeLabel : `${scopeLabel} · Read-only`;
  row.querySelector(".description")!.textContent = skill.description;
  row.querySelector(".path")!.textContent = skill.path;
  updateEnablement(row, skill);

  if (editable) {
    row.querySelector(".locked")!.remove();
    const control = row.querySelector("input")!;
    const name = duplicate ? `${skill.name} (${skill.path})` : skill.name;
    control.setAttribute("aria-label", `Allow automatic invocation for ${name}`);
    control.checked = skill.allowImplicitInvocation === true;
    // Native disabled would remove keyboard focus while the write is pending.
    control.addEventListener("click", (event) => {
      if (loading || saving.has(skill.id)) event.preventDefault();
    });
    control.addEventListener("change", () => void save(skill, row, control));
  } else {
    row.querySelector(".toggle")!.remove();
    const state = row.querySelector<HTMLElement>(".locked span")!;
    state.textContent = skill.allowImplicitInvocation === null ? "Invalid" : skill.allowImplicitInvocation ? "On" : "Off";
    if (skill.policyState === "invalid") state.classList.add("error");
    if (skill.reason) {
      const reason = row.querySelector<HTMLElement>(".reason")!;
      reason.textContent = skill.reason;
      reason.hidden = false;
      if (skill.policyState === "invalid") reason.classList.add("error");
    }
  }
  return row;
}

function filter() {
  const query = search.value.trim().toLocaleLowerCase();
  let visible = 0;
  data.skills.forEach((skill, index) => {
    const matches = (scope.value === "all" || skill.scope === scope.value)
      && `${skill.name} ${skill.description} ${skill.path}`.toLocaleLowerCase().includes(query);
    (list.children[index] as HTMLElement).hidden = !matches;
    if (matches) visible++;
  });
  const total = data.skills.length;
  const amount = visible === total ? total : `${visible} of ${total}`;
  count.textContent = `${amount} ${total === 1 ? "skill" : "skills"}`;
  empty.hidden = visible > 0;
  if (scope.value === "project" && !data.context?.selectedProjectId) {
    empty.textContent = "Choose a project folder to see its skills.";
  } else {
    empty.textContent = total ? "No skills match these filters." : "No skills found in the configured folders.";
  }
}

function accept(next: SkillList) {
  data = next;
  const current = data.projects.find((p) => p.id === data.context?.currentProjectId);
  const selected = data.projects.find((p) => p.id === data.context?.selectedProjectId);
  project.replaceChildren(
    new Option(current ? `Current chat: ${current.name}` : "No project", ""),
    ...(current ? [new Option("No project", "personal")] : []),
    ...data.projects.map((p) => new Option(p.cwd ? `${p.name} — ${p.cwd}` : p.name, `project:${p.id}`)),
    new Option("Add project…", "add"),
  );
  project.value = selection;
  if (project.selectedIndex < 0) project.value = selection = "";
  const ambiguous = selected && data.projects.some((p) => p.id !== selected.id && p.name === selected.name);
  projectName.textContent = ambiguous && selected.cwd ? selected.cwd : selected?.name ?? "No project";
  project.title = data.context?.directory ?? "Choose or add a project";

  const expanded = new Set(Array.from(list.querySelectorAll(".expanded"), (row) => row.id));
  const names = new Map<string, number>();
  for (const skill of data.skills) names.set(skill.name, (names.get(skill.name) ?? 0) + 1);
  list.replaceChildren(...data.skills.map((skill) =>
    skillRow(skill, names.get(skill.name)! > 1, expanded.has(`skill-${skill.id}`))));
  filter();
  message(data.errors.join(" · "), data.errors.length > 0);
}

function closeProjectForm() {
  projectForm.hidden = true;
  projectForm.reset();
  projectError.textContent = "";
  projectPath.removeAttribute("aria-invalid");
}

function listArgs(choice: string) {
  if (choice === "personal") return { personalOnly: true };
  if (choice.startsWith("project:")) return { projectId: choice.slice("project:".length) };
  return {};
}

async function load(choice = selection) {
  if (!connected || loading || saving.size) return;
  const trigger = document.activeElement;
  loading = true;
  updateControls();
  const adding = choice === "add";
  if (adding) {
    projectError.textContent = "";
    projectPath.removeAttribute("aria-invalid");
  } else {
    message("Reading skills…");
  }
  try {
    const result = adding
      ? await call("add_project", { path: projectPath.value.trim() })
      : await call(LIST_TOOL, listArgs(choice));
    const next = ListOutput.parse(result);
    if (adding) {
      selection = next.context?.selectedProjectId ? `project:${next.context.selectedProjectId}` : "";
      closeProjectForm();
    } else {
      selection = choice;
    }
    accept(next);
  } catch (error) {
    project.value = selection;
    if (adding) {
      projectPath.setAttribute("aria-invalid", "true");
      projectError.textContent = error instanceof Error ? error.message : "Could not open project folder.";
    } else {
      message(error instanceof Error ? error.message : "Could not load skills.", true);
    }
  } finally {
    loading = false;
    updateControls();
  }
  if (document.activeElement === document.body) {
    if (adding) (projectForm.hidden ? project : projectPath).focus();
    else if (trigger instanceof HTMLElement) trigger.focus();
  }
}

search.addEventListener("input", filter);
scope.addEventListener("change", filter);
project.addEventListener("change", () => {
  if (project.value === "add") {
    project.value = selection;
    projectForm.hidden = false;
    projectPath.focus();
  } else {
    closeProjectForm();
    void load(project.value);
  }
});
document.querySelector("#cancel-project")!.addEventListener("click", () => {
  closeProjectForm();
  project.focus();
});
projectForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void load("add");
});
refresh.addEventListener("click", () => void load());
app.onhostcontextchanged = theme;
app.ontoolresult = (result) => {
  const parsed = ListOutput.safeParse(result.structuredContent);
  if (parsed.success && !saving.size && !loading) {
    const context = parsed.data.context;
    if (context) {
      selection = context.selectedProjectId === context.currentProjectId ? ""
        : context.selectedProjectId ? `project:${context.selectedProjectId}` : "personal";
    }
    accept(parsed.data);
    updateControls();
  }
  // Reopen a retained inline instance when the launch tool is called again.
  if (connected) void expand();
};
try {
  await app.connect(undefined, { timeout: 15_000 });
  connected = true;
  const context = app.getHostContext();
  if (context) theme(context);
  await expand();
  await load();
} catch (error) {
  message(error instanceof Error ? error.message : "Desktop bridge unavailable.", true);
}
