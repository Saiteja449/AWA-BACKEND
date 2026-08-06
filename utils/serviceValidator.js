export const validServices = [
  "digital marketing",
  "java full stack",
  "cybersecurity",
  "Gen AI",
  "Mobile application",
  ".net",
  "web designing",
  "content writing",
  "general enquiry",
];

export const mapService = (incomingService) => {
  if (!incomingService || typeof incomingService !== "string") return "general enquiry";
  const s = incomingService.toLowerCase();
  
  // Try exact match first (case-insensitive)
  const exactMatch = validServices.find(vs => vs.toLowerCase() === s);
  if (exactMatch) return exactMatch;
  
  if (s.includes("marketing") || s.includes("digital")) return "digital marketing";
  if (s.includes("java") || s.includes("full stack")) return "java full stack";
  if (s.includes("cyber") || s.includes("cybersecurity")) return "cybersecurity";
  if (s.includes("gen") || s.includes("ai")) return "Gen AI";
  if (s.includes("mobile") || s.includes("app")) return "Mobile application";
  if (s.includes(".net") || s.includes("dotnet")) return ".net";
  if (s.includes("web") || s.includes("design")) return "web designing";
  if (s.includes("content") || s.includes("write")) return "content writing";
  
  return "general enquiry";
};
