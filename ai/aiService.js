import {
  GoogleGenerativeAIEmbeddings,
  ChatGoogleGenerativeAI,
} from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import { QdrantVectorStore } from "@langchain/qdrant";
import { QdrantClient } from "@qdrant/js-client-rest";
import { z } from "zod";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

import Lead from "../models/Lead.js";
import Message from "../models/Message.js";
import AILog from "../models/AILog.js";
import Followup from "../models/Followup.js";
import Notification from "../models/Notification.js";
import User from "../models/User.js";
import AssignmentState from "../models/AssignmentState.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.join(__dirname, "../.env") });

// Initialize Qdrant Vector Store Lazily
let qdrantVectorStore = null;

const initVectorStore = async () => {
  if (qdrantVectorStore) return qdrantVectorStore;

  try {
    const qdrantUrl = process.env.CLUSTER_ENDPOINT;
    const qdrantApiKey = process.env.QDRANT_API_KEY;

    if (!qdrantUrl || !qdrantApiKey) {
      console.warn(
        "QDRANT_URL or QDRANT_API_KEY not found in .env. RAG context will be empty.",
      );
      return null;
    }

    const client = new QdrantClient({
      url: qdrantUrl,
      apiKey: qdrantApiKey,
    });

    const embeddings = new GoogleGenerativeAIEmbeddings({
      apiKey: process.env.GEMINI_API_KEY,
      model: "gemini-embedding-2",
    });

    qdrantVectorStore = new QdrantVectorStore(embeddings, {
      client,
      collectionName: "academy_kb",
    });

    return qdrantVectorStore;
  } catch (e) {
    console.warn("Qdrant Vector store initialization failed:", e.message);
    return null;
  }
};

// Define Structured Output Schema
const qualificationSchema = z.object({
  reply: z
    .string()
    .describe(
      "Your reply text to the user. Provide comprehensive answers and guide the user naturally without forcing unnecessary questions.",
    ),
  qualification: z
    .object({
      courseType: z
        .string()
        .default("")
        .describe(
          "Type of course (e.g., Java Full Stack, Digital Marketing). Return empty string if not mentioned in the current input.",
        ),
      priorKnowledge: z
        .string()
        .default("")
        .describe(
          "Prior knowledge level or experience. Return empty string if not mentioned in the current input.",
        ),
      studentAge: z
        .string()
        .default("")
        .describe(
          "Age of the student. Return empty string if not mentioned in the current input.",
        ),
      city: z
        .string()
        .default("")
        .describe(
          "City of the user. Return empty string if not mentioned in the current input.",
        ),
      intent: z
        .string()
        .default("")
        .describe(
          "Course or service user is interested in. Return empty string if not mentioned in the current input.",
        ),
      specialRequirements: z
        .string()
        .default("")
        .describe(
          "Special needs, timing constraints, custom batches, etc. 'None' if specified none, empty string if not mentioned.",
        ),
      urgency: z
        .string()
        .default("Medium")
        .describe("High, Medium, or Low urgency based on context."),
      interestScore: z
        .number()
        .default(5)
        .describe("1 to 10 interest score based on engagement."),
    })
    .default({
      courseType: "",
      priorKnowledge: "",
      studentAge: "",
      city: "",
      intent: "",
      specialRequirements: "",
      urgency: "Medium",
      interestScore: 5,
    }),
  tags: z
    .array(z.string())
    .default([])
    .describe("Relevant tags (e.g., 'Hot Lead', 'Interested')."),
  disableAI: z
    .boolean()
    .default(false)
    .describe(
      "Set to true if user asks for human/support, confirms 'yes' to support team offer, or if AI cannot answer.",
    ),
  summary: z
    .string()
    .default("")
    .describe("One sentence summary of the conversation so far."),
  sentiment: z
    .string()
    .default("Neutral")
    .describe("Positive, Neutral, or Negative."),
  probabilityOfConversion: z
    .number()
    .default(50)
    .describe("0 to 100 estimated probability."),
  nextAction: z.string().default("").describe("Next step for the sales team."),
  triggerActions: z
    .object({
      createFollowUp: z
        .boolean()
        .default(false)
        .describe("Set true if user asked for a callback."),
      followUpNotes: z.string().default("").describe("Notes for the callback."),
      followUpDate: z
        .string()
        .default("")
        .describe("Date string for follow up if requested."),
      addNote: z
        .string()
        .default("")
        .describe("Any specific notes for the CRM lead record."),
    })
    .default({
      createFollowUp: false,
      followUpNotes: "",
      followUpDate: "",
      addNote: "",
    }),
});

export const generateAIResponse = async (leadId, incomingText) => {
  try {
    const geminiApiKey = process.env.GEMINI_API_KEY;

    if (!geminiApiKey) {
      console.error(
        "GEMINI_API_KEY is not defined in the environment variables.",
      );
    }

    const lead = await Lead.findById(leadId);
    if (!lead) {
      throw new Error(`Lead not found with ID: ${leadId}`);
    }

    // Auto-assign representative if currently Unassigned or not set
    let assignedRep = lead.assignedTo;
    if (!assignedRep || assignedRep === "Unassigned") {
      const representatives = await User.find({ role: "sales person" }).sort({
        _id: 1,
      });
      if (representatives && representatives.length > 0) {
        let state = await AssignmentState.findOne({ key: "leadAssignment" });
        if (!state) {
          state = await AssignmentState.create({
            key: "leadAssignment",
            lastAssignedIndex: -1,
          });
        }
        let nextIndex = state.lastAssignedIndex + 1;
        if (nextIndex >= representatives.length) nextIndex = 0;

        assignedRep = representatives[nextIndex].name;
        state.lastAssignedIndex = nextIndex;
        await state.save();

        lead.assignedTo = assignedRep;
        await lead.save();

        // Create Lead Notification
        const assignedAgent = await User.findOne({ name: assignedRep });
        const targetUsers = assignedAgent ? [assignedAgent._id] : [];
        await Notification.create({
          title: "Lead Assigned by AI",
          message: `Lead ${lead.name} has been assigned to ${assignedRep}.`,
          type: "lead_update",
          targetRoles: ["sales manager"],
          targetUsers: targetUsers,
        });
      } else {
        assignedRep = "Our team";
      }
    }

    // RAG Context Retrieval from Qdrant
    const vs = await initVectorStore();
    let ragContext = "";
    if (vs) {
      const userIntent = lead.aiQualification?.intent || lead.service || "";
      const searchQuery = userIntent
        ? `${userIntent} ${incomingText.trim()}`
        : incomingText.trim();
      const results = await vs.similaritySearch(searchQuery, 8);
      ragContext = results.map((r) => r.pageContent).join("\n\n");
    }

    // History
    const historyDocs = await Message.find({ leadId })
      .sort({ timestamp: -1 })
      .limit(8);
    const history = historyDocs.reverse();
    const formattedHistory = history.map((msg) => ({
      role: msg.direction === "incoming" ? "user" : "model",
      text: msg.text,
    }));
    const chatHistoryLog = formattedHistory
      .map((h) => `${h.role === "user" ? "Customer" : "AI Agent"}: ${h.text}`)
      .join("\n");

    const lastAgentMessage = [...formattedHistory]
      .reverse()
      .find((h) => h.role === "model");
    const lastAgentMessageText = lastAgentMessage
      ? lastAgentMessage.text
      : "(none — this is the first message to this lead)";

    const systemPrompt = `You are the AI assistant for AWA Educational Academy, a premier learning institute offering state-of-the-art training courses.

KNOWLEDGE BASE:
${ragContext || "(No relevant information found in Knowledge Base)"}

LEAD CONTEXT:
Name: ${lead.name} | Phone: ${lead.phone} | Rep: ${assignedRep}
Already Collected:
- Lead Course Interest: ${lead.service || "Missing"}
- AI Extracted Intent: ${lead.aiQualification?.intent || "Missing"}
- City: ${lead.aiQualification?.city || "Missing"}
- Course Type: ${lead.aiQualification?.courseType || "Missing"}

HISTORY:
${chatHistoryLog || "(None)"}

LAST AGENT MSG: "${lastAgentMessageText}"
USER MSG: "${incomingText}"

CRITICAL RULES:
1. TONE & GREETING: Act as a friendly, professional academic counselor. If this is the first message (HISTORY is (None)), warmly welcome the user to AWA Academy and greet them before assisting.
2. CONTEXT AWARENESS: Always use the LEAD CONTEXT and HISTORY to understand what course the user is inquiring about.
3. MISSING INFO / FALLBACK: You MUST ONLY use the information provided in the KNOWLEDGE BASE. Do NOT invent or assume any information. If you DO NOT have the proper information in the KNOWLEDGE BASE to answer the user's question, politely inform the user, and let them know that ${assignedRep} from our student counseling team will contact them shortly.
4. MEDIA ATTACHMENTS: If the user sends an image, video, or attachment, you MUST respond with: "I noticed you sent an attachment! I can only read text messages right now. Could you please describe your query in text, or let me know if you'd like to speak with a counselor?"
5. PASSIVE EXTRACTION: Even though you won't ask for it, if the user naturally mentions their 'Course Type', 'City', 'Intent', 'Prior Knowledge', etc., you MUST extract that info into the corresponding JSON fields so it can be saved.
6. RESTRICTIONS: NEVER ask for Student Name, Gender, Address, Packages, Payment, Phone, Email, or OTP.
7. COMPLETION & HUMAN HANDOFF: If the user explicitly asks to speak with a human, says 'yes' or requests support when offered, or if you cannot answer their question, inform them that ${assignedRep} will contact them shortly and set disableAI=true.
8. OUTPUT: Respond purely via the structured JSON schema.
9. WHATSAPP FORMATTING (CRITICAL): Do NOT write long paragraphs. Your response MUST be formatted for WhatsApp. Use short, punchy sentences. Add double line breaks between distinct thoughts or steps. Use bullet points or numbered lists where appropriate. Include relevant emojis naturally. NEVER return a huge wall of text.
10. OFF-TOPIC FILTER: Only respond to questions about AWA Academy, its courses (Digital Marketing, Java Full Stack, Cybersecurity, Gen AI, Mobile Application, .NET, Web Designing, Content Writing), or general education. If the user asks any off-topic or unrelated questions, politely decline and state that you can only assist with AWA-related queries.
11. FRUSTRATION & REPEATED QUESTIONS: If the user appears frustrated, expresses annoyance, or repeatedly asks a question that was not solved by previous messages, politely answer their question and ask: "Do you need a student counselor to assist you?" If the user responds "yes" (or expresses intent to connect with support), you MUST set disableAI=true and inform them that ${assignedRep} from our counseling team will reach out to them shortly.`;

    const groqApiKey = process.env.GROQ_API_KEY;
    if (!groqApiKey) {
      console.warn("GROQ_API_KEY is not defined in the environment variables.");
      return "I'm currently unable to assist because the AI configuration is missing. Please contact support.";
    }

    const modelGroqPrimary = new ChatOpenAI({
      modelName: "llama-3.3-70b-versatile",
      temperature: 0,
      maxTokens: 1500,
      apiKey: groqApiKey,
      configuration: { baseURL: "https://api.groq.com/openai/v1" },
    });

    const modelGeminiFallback = new ChatGoogleGenerativeAI({
      model: "gemini-2.5-flash",
      temperature: 0,
      maxOutputTokens: 1500,
      apiKey: process.env.GEMINI_API_KEY,
    });

    const modelOpenRouterFallback = new ChatOpenAI({
      modelName: "openrouter/auto",
      temperature: 0,
      maxTokens: 1500,
      apiKey: process.env.OPENROUTER_API_KEY,
      configuration: { baseURL: "https://openrouter.ai/api/v1" },
    });

    const modelsToTry = [
      {
        name: "OpenRouter",
        baseModel: modelOpenRouterFallback,
        method: "jsonMode",
      },
      { name: "Groq", baseModel: modelGroqPrimary, method: "jsonMode" },
      { name: "Gemini", baseModel: modelGeminiFallback },
    ];

    const jsonSchemaString = `
YOU MUST RETURN ONLY A VALID JSON OBJECT MATCHING EXACTLY THIS SCHEMA. DO NOT RETURN MARKDOWN OR TEXT.
{
  "reply": "string (Your reply text to the user)",
  "qualification": {
    "courseType": "string",
    "priorKnowledge": "string",
    "studentAge": "string",
    "city": "string",
    "intent": "string",
    "specialRequirements": "string",
    "urgency": "string (High, Medium, Low)",
    "interestScore": "number (1-10)"
  },
  "tags": ["string"],
  "disableAI": "boolean",
  "summary": "string",
  "sentiment": "string (Positive, Neutral, Negative)",
  "probabilityOfConversion": "number (0-100)",
  "nextAction": "string",
  "triggerActions": {
    "createFollowUp": "boolean",
    "followUpNotes": "string",
    "followUpDate": "string",
    "addNote": "string"
  }
}`;

    const extractJSON = (text) => {
      try {
        const match = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (match) return JSON.parse(match[1]);
        const start = text.indexOf("{");
        const end = text.lastIndexOf("}");
        if (start !== -1 && end !== -1)
          return JSON.parse(text.substring(start, end + 1));
        return JSON.parse(text);
      } catch (e) {
        return null;
      }
    };

    let parsed = null;
    let lastError = null;

    console.log("Generating AI response with fallback strategy...");

    for (let i = 0; i < modelsToTry.length; i++) {
      const currentModel = modelsToTry[i];
      try {
        console.log(`Attempting model: ${currentModel.name}`);
        const localSystemPrompt = systemPrompt + "\n\n" + jsonSchemaString;

        try {
          // Attempt 1: Native structured output
          const structuredModel = currentModel.baseModel.withStructuredOutput(
            qualificationSchema,
            currentModel.method
              ? { name: "generate_response", method: currentModel.method }
              : undefined,
          );
          parsed = await structuredModel.invoke([
            ["system", systemPrompt], // Uses standard prompt for native structured output
            ["user", incomingText],
          ]);
        } catch (err) {
          console.warn(
            `Native structured output threw an error for ${currentModel.name}, trying manual JSON extraction...`,
          );
        }

        if (!parsed) {
          // Attempt 2: Manual extraction
          const rawResponse = await currentModel.baseModel.invoke([
            ["system", localSystemPrompt],
            ["user", incomingText],
          ]);
          parsed = extractJSON(rawResponse.content);
        }

        if (!parsed) {
          throw new Error(
            "Model failed to produce valid JSON via native calling AND manual extraction.",
          );
        }

        console.log(`Success with model: ${currentModel.name}`);
        break;
      } catch (e) {
        lastError = e;
        console.warn(
          `Model ${currentModel.name} fallback index ${i} failed. Error message: ${e.message}`,
        );
      }
    }

    if (!parsed) {
      console.error(
        "All AI models failed. Using hard fallback.",
        lastError?.message,
      );
      parsed = {
        reply:
          "I'm sorry, but I'm unable to assist with this request right now. I'll connect you with one of our team members, who will continue assisting you shortly.",
        disableAI: true,
        summary: "System failure. Handoff to human.",
        qualification: {},
        tags: [],
        sentiment: "Neutral",
        probabilityOfConversion: 50,
        nextAction: "Contact lead manually due to AI failure",
        triggerActions: {
          createFollowUp: false,
          followUpNotes: "",
          followUpDate: "",
          addNote: "",
        },
      };
    }

    await AILog.create({
      leadId,
      prompt: systemPrompt + "\n\nUser Message: " + incomingText,
      response: JSON.stringify(parsed, null, 2),
      model: "openrouter/auto (OpenRouter + Qdrant)",
      tokensUsed: 0,
    });

    const updatePayload = {};

    if (parsed.qualification) {
      const aiData = parsed.qualification || {};
      const prevQual = lead.aiQualification || {};

      updatePayload.lastMessage = incomingText;
      updatePayload.lastActivity = new Date();
      updatePayload.aiQualification = {
        courseType: aiData.courseType || prevQual.courseType || "",
        priorKnowledge: aiData.priorKnowledge || prevQual.priorKnowledge || "",
        studentAge: aiData.studentAge || prevQual.studentAge || "",
        city: aiData.city || prevQual.city || "",
        intent: aiData.intent || prevQual.intent || "",
        specialRequirements:
          aiData.specialRequirements || prevQual.specialRequirements || "",
        urgency: aiData.urgency || prevQual.urgency || "Medium",
        interestScore: aiData.interestScore ?? prevQual.interestScore ?? 0,
      };

      const validServices = [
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
      const rawIntent = aiData.intent || "";

      let matchedService = validServices.find(
        (s) => s.toLowerCase() === rawIntent.toLowerCase(),
      );
      if (!matchedService) {
        const combinedText = `${rawIntent} ${incomingText}`.toLowerCase();
        if (combinedText.includes("marketing") || combinedText.includes("digital")) matchedService = "digital marketing";
        else if (combinedText.includes("java") || combinedText.includes("full stack")) matchedService = "java full stack";
        else if (combinedText.includes("cyber")) matchedService = "cybersecurity";
        else if (combinedText.includes("gen") || combinedText.includes("ai")) matchedService = "Gen AI";
        else if (combinedText.includes("mobile") || combinedText.includes("app")) matchedService = "Mobile application";
        else if (combinedText.includes(".net") || combinedText.includes("dotnet")) matchedService = ".net";
        else if (combinedText.includes("web") || combinedText.includes("design")) matchedService = "web designing";
        else if (combinedText.includes("content") || combinedText.includes("write")) matchedService = "content writing";
      }

      if (matchedService) {
        updatePayload.service = matchedService;
      }

      const resolvedCity = aiData.city || prevQual.city;
      if (resolvedCity) updatePayload.city = resolvedCity;
    }

    if (parsed.tags && parsed.tags.length > 0) {
      const currentTags = lead.aiTags || [];
      const newTags = new Set([...currentTags, ...parsed.tags]);
      updatePayload.aiTags = Array.from(newTags);
    }

    if (parsed.summary) updatePayload.conversationSummary = parsed.summary;
    if (parsed.sentiment) updatePayload.sentiment = parsed.sentiment;
    if (parsed.probabilityOfConversion)
      updatePayload.probabilityOfConversion = parsed.probabilityOfConversion;
    if (parsed.nextAction) updatePayload.nextAction = parsed.nextAction;

    if (parsed.disableAI) {
      updatePayload.aiEnabled = false;
      await Notification.create({
        title: "AI Disabled - Human Takeover Needed",
        message: `AI has been disabled for ${lead.name} (${lead.phone}) because they requested human support or the AI reached its limit.`,
        type: "lead_update",
        targetRoles: ["sales manager", "sales person"],
      });
    }

    await Lead.findByIdAndUpdate(leadId, updatePayload);

    if (
      parsed.triggerActions?.createFollowUp &&
      parsed.triggerActions?.followUpDate
    ) {
      const existingFollowUp = await Followup.findOne({
        leadId,
        date: parsed.triggerActions.followUpDate,
      });

      if (!existingFollowUp) {
        await Followup.create({
          leadId,
          leadName: lead.name,
          type: "WhatsApp",
          date: parsed.triggerActions.followUpDate,
          time: "10:00 AM",
          priority:
            parsed.qualification?.urgency === "High" ? "High" : "Medium",
          notes:
            parsed.triggerActions.followUpNotes ||
            "Follow-up scheduled by AI Agent",
          author: "AI Agent",
        });

        await Notification.create({
          title: "Followup Created by AI",
          message: `AI Agent created a follow-up task for lead ${lead.name} on ${parsed.triggerActions.followUpDate}.`,
          type: "lead_update",
          targetRoles: ["sales manager", "sales person"],
        });
      }
    }

    if (parsed.triggerActions?.addNote) {
      await Lead.findByIdAndUpdate(leadId, {
        $set: {
          notes:
            (lead.notes || "") +
            "\n\n[AI Note]: " +
            parsed.triggerActions.addNote,
        },
      });
    }

    return (
      parsed.reply ||
      "I'm sorry, but I'm unable to assist with this request right now. I'll connect you with one of our team members, who will continue assisting you shortly."
    );
  } catch (error) {
    console.error("Error in AI Service generateAIResponse:", error);
    return "I'm sorry, but I'm unable to assist with this request right now. I'll connect you with one of our team members, who will continue assisting you shortly.";
  }
};
