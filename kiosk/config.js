// Kiosk content. Edit names and categories here.
// Each payload needs a unique "id"; each category needs an id unique within its payload.
// Every object on Home is numbered 1, 2, 3... in order and shows a plain gray picture (square-in-a-circle icon, with a +
// while it can take a video) until a video is uploaded; then it shows that video's thumbnail.
window.KIOSK_CONFIG = {
  title: "Capabilities",
  // Sections of the Home screen, in order. The bottom menu shows Home plus one button per section,
  // and each button slides the Home row to that section. Give each payload a "section" id below.
  // A payload with direct: true skips its category menu: tapping it plays its first video right away.
  // "description" is the short line under the payload's name on Home. It can also be changed in Settings (gear button),
  // which saves the change on that iPad only.
  sections: [
    { id: "sr",      name: "S&R" },
    { id: "medical", name: "Medical" },
    { id: "kinetic", name: "Kinetic" },
    { id: "platform", name: "Platform Overview" }
  ],
  payloads: [
    { id: "p1", name: "Payload Alpha", description: "",
      section: "sr", direct: true,
      categories: [{ id: "overview", name: "Overview" }, { id: "install", name: "Installation" }, { id: "ops", name: "Operations" }] },
    { id: "p2", name: "Payload Bravo", description: "",
      section: "sr",
      categories: [{ id: "overview", name: "Overview" }, { id: "features", name: "Key Features" }] },
    { id: "p7", name: "Payload Golf", description: "",
      section: "sr",
      categories: [{ id: "overview", name: "Overview" }] },
    { id: "p3", name: "Payload Charlie", description: "",
      section: "medical",
      categories: [{ id: "overview", name: "Overview" }, { id: "field", name: "Field Use" }, { id: "maint", name: "Maintenance" }] },
    { id: "p4", name: "Payload Delta", description: "",
      section: "medical",
      categories: [{ id: "overview", name: "Overview" }, { id: "specs", name: "Specifications" }] },
    { id: "p8", name: "Payload Hotel", description: "",
      section: "medical",
      categories: [{ id: "overview", name: "Overview" }] },
    { id: "p5", name: "Payload Echo", description: "",
      section: "kinetic",
      categories: [{ id: "overview", name: "Overview" }, { id: "missions", name: "Missions" }] },
    { id: "p6", name: "Payload Foxtrot", description: "",
      section: "kinetic",
      categories: [{ id: "overview", name: "Overview" }, { id: "demo", name: "Live Demo" }] },
    { id: "p9", name: "Payload India", description: "",
      section: "kinetic",
      categories: [{ id: "overview", name: "Overview" }] },
    // inline: true shows this payload's videos (and empty slots up to three) right on Home, each looking like every other object.
    { id: "platform", name: "Platform Overview", description: "",
      section: "platform", direct: true, inline: true,
      categories: [{ id: "overview", name: "Overview" }] }
  ]
};
