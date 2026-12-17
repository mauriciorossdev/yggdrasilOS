import { describe, expect, it } from "vitest";
import { voiceCommand } from "./commands.js";

describe("voiceCommand", () => {
  it("knows the request to arrange the windows, as speech recognition writes it", () => {
    for (const said of ["Ordena las ventanas.", "Acomoda las ventanas, por favor.", "¡Organiza ventanas!", "Arrange the windows, please."]) {
      expect(voiceCommand(said), said).toBe("arrange");
    }
  });

  it("leaves anything longer to the model", () => {
    for (const said of ["ordena las ventanas de mi casa", "no ordenes las ventanas", "cómo ordeno las ventanas", "ordena mis documentos"]) {
      expect(voiceCommand(said), said).toBeNull();
    }
  });
});
