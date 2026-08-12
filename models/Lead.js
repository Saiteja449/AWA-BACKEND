import mongoose from "mongoose";

const leadSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    phone: {
      type: String,
      required: true,
    },
    email: {
      type: String,
    },
    source: {
      type: String,
      enum: [
        "Email",
        "WhatsApp",
        "Meta Ads",
        "Website Form",
        "Call",
        "Manual Entry",
      ],
      default: "Manual Entry",
    },
    service: {
      type: String,
      enum: [
        "digital marketing",
        "java full stack",
        "cybersecurity",
        "Gen AI",
        "Mobile application",
        ".net",
        "web designing",
        "content writing",
        "general enquiry",
      ],
      required: true,
      default: "general enquiry",
    },

    assignedTo: {
      type: String,
      default: "Unassigned",
    },
    joinedAt: {
      type: Date,
    },
    status: {
      type: String,
      enum: [
        "New",
        "Follow Up",
        "Not Interested",
        "Not Responding",
        "Not Attended",
        "Price Issue",
        "Joined",
        "Active",
      ],
      default: "New",
    },
    leadType: {
      type: String,
      default: "Client",
    },
    providerService: {
      type: String,
    },
    nextFollowUp: {
      type: String, // Kept as string to easily map to HTML date input format "YYYY-MM-DD"
    },
    followupTime: {
      type: String,
    },
    notes: {
      type: String,
      default: "No message provided",
    },
    city: {
      type: String,
    },
    preferredContactMethod: {
      type: String,
      enum: ["Email", "SMS", "WhatsApp", "Phone", ""],
      default: "",
    },
    importantLead: {
      type: Boolean,
      default: false,
    },
    appointmentDate: {
      type: String,
    },
    appointmentTime: {
      type: String,
    },
    lastMessage: {
      type: String,
    },
    lastActivity: {
      type: Date,
    },
    aiEnabled: {
      type: Boolean,
      default: true,
    },
    aiQualification: {
      courseType: { type: String, default: "" },
      priorKnowledge: { type: String, default: "" },
      studentAge: { type: String, default: "" },
      city: { type: String, default: "" },
      intent: { type: String, default: "" },
      budget: { type: String, default: "" },
      specialRequirements: { type: String, default: "" },
      urgency: { type: String, default: "" },
      interestScore: { type: Number, default: 0 },
    },
    aiTags: {
      type: [String],
      default: [],
    },
    isOldLead: {
      type: Boolean,
      default: false,
    },
    conversationSummary: {
      type: String,
    },
    sentiment: {
      type: String,
    },
    probabilityOfConversion: {
      type: Number,
    },
    nextAction: {
      type: String,
    },
    followUpCount: {
      type: Number,
      default: 0,
    },
    recordings: [
      {
        name: String,
        url: String,
        analysisStatus: {
          type: String,
          enum: ["pending", "completed", "failed"],
          default: "pending",
        },
        analysis: String,
        uploadedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
    lastFollowUpSentAt: {
      type: Date,
    },
    automatedFollowUpsActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

// Cascade delete associated records when a lead is deleted
leadSchema.pre("findOneAndDelete", async function () {
  const doc = await this.model.findOne(this.getQuery());
  if (doc) {
    const id = doc._id;
    await mongoose.model("Followup").deleteMany({ leadId: id });
    await mongoose.model("Conversation").deleteMany({ leadId: id });
    await mongoose.model("Message").deleteMany({ leadId: id });
    await mongoose.model("AILog").deleteMany({ leadId: id });
  }
});

leadSchema.pre("deleteOne", { document: true, query: true }, async function () {
  const id =
    this._id ||
    (this.getQuery && (await this.model.findOne(this.getQuery()))?._id);
  if (id) {
    await mongoose.model("Followup").deleteMany({ leadId: id });
    await mongoose.model("Conversation").deleteMany({ leadId: id });
    await mongoose.model("Message").deleteMany({ leadId: id });
    await mongoose.model("AILog").deleteMany({ leadId: id });
  }
});

// Convert _id to id for frontend compatibility
leadSchema.set("toJSON", {
  virtuals: true,
  versionKey: false,
  transform: function (doc, ret) {
    ret.id = ret._id.toString();
    delete ret._id;
  },
});

const Lead = mongoose.model("Lead", leadSchema);
export default Lead;
