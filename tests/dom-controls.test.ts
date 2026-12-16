import { expect, test as it } from "bun:test";
import assert from "node:assert/strict";
import { NodeRuntime } from "node-web-session/source";

it("DOM focus: ignores disabled and detached controls and reports focus transitions", () => {
  NodeRuntime.run(() => {
    const main = document.createElement("main");
    const first = document.createElement("input");
    const second = document.createElement("input");
    const disabled = document.createElement("button");
    disabled.disabled = true;
    main.append(first, second, disabled);
    document.body.append(main);

    expect(document.activeElement).toBe(document.body);
    first.focus();
    disabled.focus();
    document.createElement("input").focus();
    expect(document.activeElement).toBe(first);

    const heard: Array<[string, EventTarget | null, EventTarget | null]> = [];
    first.addEventListener("blur", (event) => heard.push([event.type, event.target, event.relatedTarget]));
    second.addEventListener("focus", (event) => heard.push([event.type, event.target, event.relatedTarget]));
    main.addEventListener("focusout", (event) => heard.push([event.type, event.target, event.relatedTarget]));
    main.addEventListener("focusin", (event) => heard.push([event.type, event.target, event.relatedTarget]));
    main.addEventListener("focus", (event) => heard.push(["bubbled focus", event.target, event.relatedTarget]));
    main.addEventListener("blur", (event) => heard.push(["bubbled blur", event.target, event.relatedTarget]));

    second.focus();
    expect(document.activeElement).toBe(second);
    expect(heard).toHaveLength(4);
    expect(heard).toContainEqual(["blur", first, second]);
    expect(heard).toContainEqual(["focusout", first, second]);
    expect(heard).toContainEqual(["focus", second, first]);
    expect(heard).toContainEqual(["focusin", second, first]);
    second.focus();
    expect(heard).toHaveLength(4);
    second.blur();
    expect(document.activeElement).toBe(document.body);
    second.focus();
    second.remove();
    expect(document.activeElement).toBe(document.body);
    main.append(second);
    expect(document.activeElement).toBe(document.body);
  });
});

it("DOM focus: React-style lookup can follow the focused iframe into its local document", () => {
  NodeRuntime.run(() => {
    const iframe = document.createElement("iframe");
    document.body.append(iframe);
    expect(iframe).toBeInstanceOf(window.HTMLIFrameElement);
    const childDocument = iframe.contentDocument;
    assert.ok(childDocument);
    expect(childDocument).not.toBe(document);
    expect(iframe.contentWindow?.document).toBe(childDocument);
    const input = childDocument.createElement("input");
    childDocument.body.append(input);
    input.focus();
    expect(document.activeElement).toBe(iframe);
    expect(childDocument.activeElement).toBe(input);
  });
});

it("DOM selection: rejects unsupported types and clamps text ranges without stealing focus", () => {
  NodeRuntime.run(() => {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    expect(checkbox.selectionStart).toBeNull();
    assert.throws(() => checkbox.setSelectionRange(0, 1), { name: "InvalidStateError" });

    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    document.body.append(input, textarea);
    for (const control of [input, textarea]) {
      control.value = "Preview";
      control.setSelectionRange(2, 50, "backward");
      expect([control.selectionStart, control.selectionEnd, control.selectionDirection]).toEqual([2, 7, "backward"]);
      expect(document.activeElement).toBe(document.body);
      control.setSelectionRange(5, 1);
      expect([control.selectionStart, control.selectionEnd]).toEqual([1, 1]);
      control.select();
      expect([control.selectionStart, control.selectionEnd]).toEqual([0, 7]);
      control.blur();
    }
  });
});

it("DOM controls: synthetic keyboard events leave an assigned input value and selection intact", () => {
  NodeRuntime.run(() => {
    const input = document.body.appendChild(document.createElement("input"));
    input.value = "Draft";
    input.focus();
    input.setSelectionRange(1, 4);
    const edits: string[] = [];
    for (const type of ["beforeinput", "input", "change"]) {
      input.addEventListener(type, (event) => edits.push(event.type));
    }

    for (const key of ["x", "Backspace", "ArrowLeft"]) {
      for (const type of ["keydown", "keypress", "keyup"]) {
        expect(input.dispatchEvent(new globalThis.KeyboardEvent(type, { key, cancelable: true }))).toBe(true);
        expect(input.value).toBe("Draft");
        expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4]);
      }
    }
    expect(edits).toEqual([]);
  });
});

it("DOM controls: synthetic Enter, Space and Tab do not click, submit or move focus", () => {
  NodeRuntime.run(() => {
    const form = document.body.appendChild(document.createElement("form"));
    const text = form.appendChild(document.createElement("input"));
    const checkbox = form.appendChild(document.createElement("input"));
    checkbox.type = "checkbox";
    const submit = form.appendChild(document.createElement("input"));
    submit.type = "submit";
    const effects: string[] = [];
    for (const type of ["click", "focus", "blur", "input", "change", "submit"]) {
      form.addEventListener(type, (event) => {
        effects.push(event.type);
        event.preventDefault();
      }, true);
    }

    for (const [control, key, focused] of [
      [text, "Enter", text], [checkbox, " ", checkbox], [submit, "Enter", submit],
      [text, "Tab", text], [checkbox, " ", text],
    ] as const) {
      focused.focus();
      effects.length = 0;
      for (const type of ["keydown", "keypress", "keyup"]) {
        expect(control.dispatchEvent(new globalThis.KeyboardEvent(type, { key, bubbles: true, cancelable: true }))).toBe(true);
        expect(document.activeElement).toBe(focused);
        expect(checkbox.checked).toBe(false);
      }
      expect(effects).toEqual([]);
    }
  });
});

it("DOM controls: a generic click or a different mouse event reaches listeners without activating a checkbox", () => {
  NodeRuntime.run(() => {
    const input = document.body.appendChild(document.createElement("input"));
    input.type = "checkbox";
    const effects: string[] = [];
    for (const type of ["click", "mousedown", "input", "change"]) {
      input.addEventListener(type, (event) => {
        expect(input.checked).toBe(false);
        effects.push(event.type);
      });
    }

    expect(input.dispatchEvent(new globalThis.Event("click", { bubbles: true }))).toBe(true);
    expect(input.dispatchEvent(new globalThis.MouseEvent("mousedown", { bubbles: true }))).toBe(true);
    expect(input.checked).toBe(false);
    expect(effects).toEqual(["click", "mousedown"]);
  });
});

it.each([
  [false, false], [false, true], [true, true],
] as const)("DOM controls: canceling the original checkbox click restores checked state without input or change (initial: %s, changes default: %s)", (initial, changesDefault) => {
  NodeRuntime.run(() => {
    const input = document.body.appendChild(document.createElement("input"));
    input.type = "checkbox";
    input.defaultChecked = initial;
    const click = new globalThis.MouseEvent("click", { bubbles: true, cancelable: true });
    const effects: string[] = [];
    input.addEventListener("click", (event) => {
      expect(event).toBe(click);
      expect(input.checked).toBe(!initial);
      if (changesDefault) { input.defaultChecked = !initial; }
      effects.push(event.type);
    });
    document.body.addEventListener("click", (event) => event.preventDefault());
    input.addEventListener("input", (event) => effects.push(event.type));
    input.addEventListener("change", (event) => effects.push(event.type));

    expect(input.dispatchEvent(click)).toBe(false);
    expect(click.defaultPrevented).toBe(true);
    expect(input.defaultChecked).toBe(changesDefault ? !initial : initial);
    expect(input.checked).toBe(initial);
    if (!changesDefault) {
      input.defaultChecked = !initial;
      expect(input.checked).toBe(!initial);
    }
    expect(effects).toEqual(["click"]);
  });
});

it("DOM controls: canceling a synthetic form control click suppresses its submit or reset", () => {
  NodeRuntime.run(() => {
    const form = document.body.appendChild(document.createElement("form"));
    const input = form.appendChild(document.createElement("input"));
    input.defaultValue = "Initial";
    input.value = "Edited";
    const effects: string[] = [];
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      effects.push(event.type);
    });
    form.addEventListener("reset", (event) => effects.push(event.type));
    form.addEventListener("click", (event) => event.preventDefault());

    for (const type of ["submit", "reset"] as const) {
      const button = form.appendChild(document.createElement("button"));
      button.type = type;
      expect(button.dispatchEvent(new globalThis.MouseEvent("click", { bubbles: true, cancelable: true }))).toBe(false);
    }
    expect(input.value).toBe("Edited");
    expect(effects).toEqual([]);
  });
});

it("DOM controls: explicit clicks reach a disabled submitter without submitting its form", () => {
  NodeRuntime.run(() => {
    const form = document.body.appendChild(document.createElement("form"));
    const submit = form.appendChild(document.createElement("input"));
    submit.type = "submit";
    submit.disabled = true;
    const effects: string[] = [];
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      effects.push(event.type);
    });
    submit.addEventListener("click", (event) => effects.push(event.type));

    submit.click();
    expect(effects).toEqual([]);
    expect(submit.dispatchEvent(new globalThis.MouseEvent("click"))).toBe(true);
    expect(effects).toEqual(["click"]);

    submit.disabled = false;
    submit.addEventListener("click", () => { submit.disabled = true; }, { once: true });
    expect(submit.dispatchEvent(new globalThis.MouseEvent("click"))).toBe(true);
    expect(effects).toEqual(["click", "click"]);
  });
});

it("DOM controls: live values and checked state stay separate from defaults until form reset", () => {
  NodeRuntime.run(() => {
    const form = document.createElement("form");
    const input = document.createElement("input");
    input.setAttribute("value", "Initial");
    const textarea = document.createElement("textarea");
    textarea.textContent = "Draft";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.setAttribute("checked", "");
    form.append(input, textarea, checkbox);
    document.body.append(form);
    expect(input.value).toBe("Initial");
    expect(textarea.value).toBe("Draft");
    expect(checkbox.checked).toBe(true);

    input.value = "Edited";
    input.defaultValue = "New default";
    textarea.value = "Published";
    textarea.defaultValue = "New draft";
    checkbox.checked = false;
    expect(input.getAttribute("value")).toBe("New default");
    expect(input.value).toBe("Edited");
    expect(textarea.textContent).toBe("New draft");
    expect(textarea.value).toBe("Published");
    expect(checkbox.hasAttribute("checked")).toBe(true);
    expect(checkbox.checked).toBe(false);

    form.addEventListener("reset", (event) => event.preventDefault(), { once: true });
    form.reset();
    expect([input.value, textarea.value, checkbox.checked]).toEqual(["Edited", "Published", false]);
    form.reset();
    expect([input.value, textarea.value, checkbox.checked]).toEqual(["New default", "New draft", true]);
  });
});

it("DOM controls: a radio change clears only its own form and group", () => {
  NodeRuntime.run(() => {
    const firstForm = document.createElement("form");
    const secondForm = document.createElement("form");
    const first = document.createElement("input");
    const second = document.createElement("input");
    const otherForm = document.createElement("input");
    for (const radio of [first, second, otherForm]) {
      radio.type = "radio";
      radio.name = "mode";
    }
    firstForm.append(first, second);
    secondForm.append(otherForm);
    document.body.append(firstForm, secondForm);
    first.checked = true;
    otherForm.checked = true;
    second.checked = true;
    expect([first.checked, second.checked, otherForm.checked]).toEqual([false, true, true]);
  });
});

it("DOM controls: adding a radio default selects only that radio without rewriting the group's defaults", () => {
  NodeRuntime.run(() => {
    const form = document.createElement("form");
    const first = document.createElement("input");
    const second = document.createElement("input");
    for (const radio of [first, second]) {
      radio.type = "radio";
      radio.name = "mode";
    }
    form.append(first, second);
    document.body.append(form);

    first.defaultChecked = true;
    second.defaultChecked = true;
    expect([first.checked, second.checked]).toEqual([false, true]);
    expect([first.defaultChecked, second.defaultChecked]).toEqual([true, true]);

    second.removeAttribute("checked");
    expect([first.checked, second.checked]).toEqual([false, false]);
    second.setAttribute("checked", "false");
    expect([first.checked, second.checked]).toEqual([false, true]);

    first.checked = false;
    first.defaultChecked = false;
    first.defaultChecked = true;
    expect([first.checked, second.checked]).toEqual([false, true]);
  });
});

it("DOM controls: a radio reset restores one default in form order and respects cancellation", () => {
  NodeRuntime.run(() => {
    const form = document.createElement("form");
    const first = document.createElement("input");
    const second = document.createElement("input");
    for (const radio of [first, second]) {
      radio.type = "radio";
      radio.name = "mode";
    }
    form.append(first, second);
    document.body.append(form);

    second.defaultChecked = true;
    first.defaultChecked = true;
    first.checked = true;
    form.addEventListener("reset", (event) => event.preventDefault(), { once: true });
    form.reset();
    expect([first.checked, second.checked]).toEqual([true, false]);
    form.reset();
    expect([first.checked, second.checked]).toEqual([false, true]);
    expect([first.defaultChecked, second.defaultChecked]).toEqual([true, true]);

    second.removeAttributeNS(null, "checked");
    expect([first.checked, second.checked]).toEqual([false, false]);
    second.setAttributeNS("urn:example", "checked", "");
    expect([first.checked, second.checked, second.defaultChecked]).toEqual([false, false, false]);
    second.setAttributeNS(null, "checked", "");
    expect([first.checked, second.checked, second.defaultChecked]).toEqual([false, true, true]);
  });
});

it.each([["click()"], ["dispatchEvent()"]] as const)("DOM controls: canceling a radio click via %s keeps a listener's new default out of the current selection", (activation) => {
  NodeRuntime.run(() => {
    const form = document.createElement("form");
    const first = document.createElement("input");
    const second = document.createElement("input");
    for (const radio of [first, second]) {
      radio.type = "radio";
      radio.name = "mode";
    }
    form.append(first, second);
    document.body.append(form);

    first.defaultChecked = true;
    const changes: string[] = [];
    second.addEventListener("input", (event) => changes.push(event.type));
    second.addEventListener("change", (event) => changes.push(event.type));
    second.addEventListener("click", (event) => {
      expect([first.checked, second.checked]).toEqual([false, true]);
      second.defaultChecked = true;
      event.preventDefault();
    }, { once: true });
    if (activation === "click()") {
      second.click();
    } else {
      expect(second.dispatchEvent(new globalThis.MouseEvent("click", { cancelable: true }))).toBe(false);
    }
    expect([first.checked, second.checked, second.defaultChecked]).toEqual([true, false, true]);
    expect(changes).toEqual([]);
  });
});

it("DOM controls: inserting a prechecked radio clears only its new group's current selection", () => {
  NodeRuntime.run(() => {
    const form = document.body.appendChild(document.createElement("form"));
    const otherForm = document.body.appendChild(document.createElement("form"));
    const radio = (name = "mode") => Object.assign(document.createElement("input"), {
      type: "radio", name, defaultChecked: true
    });
    const first = form.appendChild(radio());
    const otherName = form.appendChild(radio("other"));
    const otherOwner = otherForm.appendChild(radio());
    const incoming = radio();
    expect([first.checked, incoming.checked]).toEqual([true, true]);

    form.appendChild(incoming);
    expect([first.checked, incoming.checked, otherName.checked, otherOwner.checked]).toEqual([false, true, true, true]);
    expect([first.defaultChecked, incoming.defaultChecked]).toEqual([true, true]);

    const unchecked = radio();
    unchecked.checked = false;
    form.appendChild(unchecked);
    expect([incoming.checked, unchecked.checked]).toEqual([true, false]);
  });
});

it("DOM controls: inserting a radio inside a fragment selects it even before the current radio in tree order", () => {
  NodeRuntime.run(() => {
    const form = document.body.appendChild(document.createElement("form"));
    const current = form.appendChild(document.createElement("input"));
    current.type = "radio";
    current.name = "mode";
    current.defaultChecked = true;

    const fragment = document.createDocumentFragment();
    const wrapper = fragment.appendChild(document.createElement("div"));
    const incoming = wrapper.appendChild(document.createElement("input"));
    incoming.type = "radio";
    incoming.name = "mode";
    incoming.checked = true;

    form.insertBefore(fragment, current);
    expect([current.checked, incoming.checked]).toEqual([false, true]);
    expect([current.defaultChecked, incoming.defaultChecked]).toEqual([true, false]);
  });
});

it("DOM controls: inserting several prechecked radios in one append selects the last inserted radio", () => {
  NodeRuntime.run(() => {
    const form = document.body.appendChild(document.createElement("form"));
    const radios = Array.from({ length: 3 }, () => Object.assign(document.createElement("input"), {
      type: "radio", name: "mode", defaultChecked: true
    }));
    form.appendChild(radios[0]);
    form.append(radios[1], radios[2]);
    expect(radios.map((radio) => radio.checked)).toEqual([false, false, true]);
    expect(radios.map((radio) => radio.defaultChecked)).toEqual([true, true, true]);
  });
});

it("DOM controls: select and option synchronize single and multiple live selections", () => {
  NodeRuntime.run(() => {
    const select = document.createElement("select");
    select.innerHTML = '<optgroup label="Colors"><option value="r">Red</option><option>Blue</option></optgroup>';
    document.body.append(select);
    const [red, blue] = Array.from(select.options);
    assert.ok(red && blue);
    expect([select.selectedIndex, select.value]).toEqual([0, "r"]);
    select.value = "missing";
    expect([select.selectedIndex, select.value, select.selectedOptions.length]).toEqual([-1, "", 0]);

    select.value = "Blue";
    expect([select.selectedIndex, red.selected, blue.selected]).toEqual([1, false, true]);
    expect(blue.hasAttribute("selected")).toBe(false);
    select.selectedIndex = 0;
    expect([select.value, blue.selected]).toEqual(["r", false]);
    select.multiple = true;
    blue.selected = true;
    expect(Array.from(select.selectedOptions)).toEqual([red, blue]);
    expect([select.selectedIndex, select.value]).toEqual([0, "r"]);
    red.remove();
    expect(Array.from(select.selectedOptions)).toEqual([blue]);
    expect([select.selectedIndex, select.value]).toEqual([0, "Blue"]);
  });
});

it.each([
  ["checkbox", "click()"], ["checkbox", "dispatchEvent()"],
  ["radio", "click()"], ["radio", "dispatchEvent()"],
] as const)("DOM controls: a %s click via %s commits checked state before input and change", (type, activation) => {
  NodeRuntime.run(() => {
    const form = document.body.appendChild(document.createElement("form"));
    const first = form.appendChild(document.createElement("input"));
    const second = form.appendChild(document.createElement("input"));
    first.type = second.type = type;
    first.name = second.name = "mode";
    first.checked = true;
    const click = new globalThis.MouseEvent("click", { bubbles: true, cancelable: true });
    const effects: string[] = [];
    for (const name of ["click", "input", "change"]) {
      form.addEventListener(name, (event) => {
        expect(event.target).toBe(second);
        expect([first.checked, second.checked]).toEqual([type === "checkbox", true]);
        if (name === "click" && activation === "dispatchEvent()") {
          expect(event).toBe(click);
        }
        if (name !== "click" && activation === "dispatchEvent()") {
          expect(click.eventPhase).toBe(Event.NONE);
          expect(click.currentTarget).toBeNull();
        }
        effects.push(name);
      });
    }

    if (activation === "click()") {
      second.click();
    } else {
      expect(second.dispatchEvent(click)).toBe(true);
    }
    expect([first.checked, second.checked]).toEqual([type === "checkbox", true]);
    expect(effects).toEqual(["click", "input", "change"]);
  });
});

it("DOM controls: an explicit click can check a detached disabled checkbox without input or change", () => {
  NodeRuntime.run(() => {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.disabled = true;
    const effects: string[] = [];
    input.addEventListener("click", (event) => {
      expect(input.checked).toBe(true);
      effects.push(event.type);
    });
    input.addEventListener("input", (event) => effects.push(event.type));
    input.addEventListener("change", (event) => effects.push(event.type));

    input.click();
    expect(input.checked).toBe(false);
    expect(effects).toEqual([]);
    expect(input.dispatchEvent(new globalThis.MouseEvent("click"))).toBe(true);
    expect(input.checked).toBe(true);
    expect(effects).toEqual(["click"]);
  });
});

it("DOM controls: a bubbling click on a button child submits once with the button as submitter", () => {
  NodeRuntime.run(() => {
    const form = document.body.appendChild(document.createElement("form"));
    const button = form.appendChild(document.createElement("button"));
    button.type = "submit";
    const label = button.appendChild(document.createElement("span"));
    const submitters: Array<HTMLElement | null> = [];
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submitters.push(event.submitter);
    });

    expect(label.dispatchEvent(new globalThis.MouseEvent("click"))).toBe(true);
    expect(submitters).toEqual([]);
    expect(label.dispatchEvent(new globalThis.MouseEvent("click", { bubbles: true }))).toBe(true);
    expect(submitters).toEqual([button]);
  });
});

it("DOM controls: an uncanceled synthetic reset click restores the form defaults", () => {
  NodeRuntime.run(() => {
    const form = document.body.appendChild(document.createElement("form"));
    const input = form.appendChild(document.createElement("input"));
    input.defaultValue = "Initial";
    input.value = "Edited";
    const reset = form.appendChild(document.createElement("input"));
    reset.type = "reset";
    const valuesAtReset: string[] = [];
    form.addEventListener("reset", () => valuesAtReset.push(input.value));

    expect(reset.dispatchEvent(new globalThis.MouseEvent("click"))).toBe(true);
    expect(valuesAtReset).toEqual(["Edited"]);
    expect(input.value).toBe("Initial");
  });
});
