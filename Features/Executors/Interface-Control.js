/* Puppet Client Interface Control executor coordinator.
 * Registers the interface-control set/clear/get commands and delegates local
 * enforcement to the three restriction controllers:
 *   - PuppetClientInterfaceLeaving    (Block Leaving)
 *   - PuppetClientInterfaceWardrobe   (Block Wardrobe)
 *   - PuppetClientInterfaceInteraction (Block Player Interaction / Also Block Self)
 * State is enforced locally on the Puppet; no extra network messages are sent.
 */
(() => {
  "use strict";

  const ROOT = window;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  const SHARED = ROOT.PuppetClientInterfaceControlShared || null;

  if (!FEATURES) {
    console.error("[Puppet Client Interface Control] Puppet composer is unavailable.");
    return;
  }
  if (!SHARED) {
    console.error("[Puppet Client Interface Control] Shared model is unavailable.");
    return;
  }

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "interface-control",

    register(Puppet) {
      if (!Puppet || typeof Puppet.registerCommand !== "function") {
        throw new Error("A valid Puppet Client PUPPET puppet is required.");
      }

      const modApi = ROOT.PuppetClientModSDK && ROOT.PuppetClientModSDK.api;
      if (!modApi || typeof modApi.hookFunction !== "function") {
        throw new Error("Puppet Client Mod SDK is unavailable; Interface Control hooks cannot be installed.");
      }

      const factoryNames = [
        "PuppetClientInterfaceLeaving",
        "PuppetClientInterfaceWardrobe",
        "PuppetClientInterfaceInteraction"
      ];
      const factories = factoryNames.map(name => {
        const factory = ROOT[name];
        if (!factory || typeof factory.create !== "function") {
          throw new Error("Interface Control controller is unavailable: " + name + ".");
        }
        return factory;
      });

      let closed = false;
      let state = SHARED.defaults();
      const unregisterCommands = [];
      const controllers = [];

      // Controllers need only the Mod SDK hook API. Blocked actions never
      // send chat or hidden network messages; state is enforced locally.
      const env = Object.freeze({ modApi });

      function destroyControllers() {
        for (const controller of controllers) {
          try { controller.destroy(); }
          catch (error) {
            console.error("[Puppet Client Interface Control] Controller cleanup failed:", error);
          }
        }
        controllers.length = 0;
      }

      try {
        for (const factory of factories) {
          const controller = factory.create(env);
          if (!controller || typeof controller.apply !== "function" ||
              typeof controller.destroy !== "function") {
            throw new Error("Interface Control controller did not return apply/destroy.");
          }
          controllers.push(controller);
        }
      } catch (error) {
        destroyControllers();
        throw error;
      }

      // Apply the state to every controller. If one controller fails, roll the
      // others back to the last applied state and rethrow; the command fails
      // closed instead of leaving a partially applied restriction set.
      function applyState(next) {
        const previous = state;
        try {
          for (const controller of controllers) controller.apply(next);
        } catch (error) {
          for (const controller of controllers) {
            try { controller.apply(previous); }
            catch (rollbackError) {
              console.error("[Puppet Client Interface Control] Rollback failed:", rollbackError);
            }
          }
          throw error;
        }
      }

      function unregisterAll() {
        while (unregisterCommands.length) {
          const remove = unregisterCommands.pop();
          try { remove?.(); }
          catch (error) {
            console.error("[Puppet Client Interface Control] Command cleanup failed:", error);
          }
        }
      }

      function cleanup() {
        if (closed) return;
        closed = true;
        unregisterAll();
        destroyControllers();
        state = SHARED.defaults();
      }

      try {
        unregisterCommands.push(Puppet.registerCommand("interface-control.set", payload => {
          if (closed) throw new Error("Interface Control is unavailable.");
          const next = SHARED.normaliseInterfaceControl(payload);
          if (!next) throw new TypeError("Interface Control settings are invalid.");
          applyState(next);
          state = next;
          return SHARED.clone(state);
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "set",
          defaultPayload: SHARED.defaults()
        }));

        unregisterCommands.push(Puppet.registerCommand("interface-control.clear", () => {
          if (closed) throw new Error("Interface Control is unavailable.");
          const next = SHARED.defaults();
          applyState(next);
          state = next;
          return SHARED.clone(state);
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "clear"
        }));

        unregisterCommands.push(Puppet.registerCommand("interface-control.get", () => {
          if (closed) throw new Error("Interface Control is unavailable.");
          return SHARED.clone(state);
        }, {
          controlId: SHARED.CONTROL_ID,
          action: "get"
        }));

        // Fresh controllers start inactive; sync them explicitly to defaults so
        // no hooks or styles can remain from an earlier lifecycle.
        applyState(state);
      } catch (error) {
        cleanup();
        throw error;
      }

      return cleanup;
    }
  });

  console.info("[Puppet Client Interface Control] Puppet executor registered.");
})();
