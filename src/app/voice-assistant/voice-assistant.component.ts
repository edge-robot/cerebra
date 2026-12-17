import {
    ChangeDetectorRef,
    Component,
    OnInit,
    TemplateRef,
    ViewChild,
    ChangeDetectionStrategy,
    DestroyRef,
    inject,
} from "@angular/core";
import {takeUntilDestroyed} from "@angular/core/rxjs-interop";
import {SidebarElement} from "../shared/interfaces/sidebar-element.interface";
import {EMPTY, Observable, defer, finalize, of, switchMap} from "rxjs";
import {ChatService} from "../shared/services/chat.service";
import {describeRequestError} from "../shared/util/request-error";
import {VoiceAssistantService} from "../shared/services/voice-assistant.service";
import {
    AbstractControl,
    FormControl,
    FormGroup,
    Validators,
    ReactiveFormsModule,
    FormsModule,
    ValidationErrors,
} from "@angular/forms";
import {NgbModal, NgbModalRef} from "@ng-bootstrap/ng-bootstrap";
import {VoiceAssistant} from "../shared/types/voice-assistant";
import {AssistantModel} from "../shared/types/assistantModel";
import {
    DIRECT_CHANNEL,
    SMART_CHANNEL,
    channelFixedByInstallation,
    channelInstallationFixedExplanation,
    installationModeLabel,
} from "../shared/types/channel-router";
import {ChannelCapabilityService} from "../shared/services/channel-capability.service";
import {
    DEFAULT_IDLE_TIMEOUT_SECONDS,
    DEFAULT_VOICE_GENDER,
    LOCAL_VOICE_INPUT,
    LOCAL_VOICE_OUTPUT,
    NEW_PERSONALITY_REASONING_EFFORT,
    PersonalityDialogValues,
    REASONING_EFFORTS,
    REASONING_EFFORT_UNMANAGED,
    REASONING_EFFORT_UNMANAGED_LABEL,
    VoiceBackendOption,
    cloudSpeechOption,
    enforcePersonalityDialog,
    readPersonalityDialog,
    reasoningAvailability,
    reasoningEffortFromStored,
    reasoningEffortLabel,
    toolCallingAvailability,
    VOICE_GENDER_OPTIONS,
    voiceInputOptions,
    voiceOutputOptions,
    reconcileVoiceSelection,
    chatModelOptions,
} from "../shared/types/personality-dialog";
import {
    DEFAULT_PROVIDER_REF,
    MISSING_KEY_MARK,
    TokenProbeState,
    effectiveCloudTokenStored,
    credentialNotice,
    isProviderConfigured,
    isProviderOptionDisabled,
    personalityAttention,
    providerOptionValue as providerOptionValueFor,
    providerRefFromSelection,
    providersForSelection,
    resolveProvider,
    retainGoneReference,
    startingModelForNewPersonality,
} from "../shared/types/provider-registry";
import {
    TokenService,
    normalizeTokenStatus,
} from "../shared/services/token.service";
import {Program} from "../shared/types/program";
import {VoiceAssistantNavComponent} from "./voice-assistant-nav/voice-assistant-nav.component";
import {Router, RouterOutlet} from "@angular/router";
import {NgClass} from "@angular/common";

@Component({
    selector: "app-voice-assistant",
    templateUrl: "./voice-assistant.component.html",
    styleUrls: ["./voice-assistant.component.scss"],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [
        VoiceAssistantNavComponent,
        RouterOutlet,
        ReactiveFormsModule,
        NgClass,
        FormsModule,
    ],
})
export class VoiceAssistantComponent implements OnInit {
    private readonly destroyRef = inject(DestroyRef);
    private readonly changeDetector = inject(ChangeDetectorRef);
    private readonly router = inject(Router);

    private readonly chatService = inject(ChatService);

    personalityForm!: FormGroup;
    uuid: string | undefined;
    /** True from sending a new personality until its answer (ADR D13). */
    saving = false;
    saveError: string | null = null;
    createNotices: string[] = [];
    /** Set while an earlier create may or may not have been stored. */
    /** Ids known before the unclear attempt and the exact values it sent. */
    private unconfirmed: {
        knownIds: Set<string>;
        attempt: string;
        attemptName: string;
    } | null = null;
    thresholdString: string | undefined;
    voiceInputs: VoiceBackendOption[] = [];
    voiceOutputs: VoiceBackendOption[] = [];
    programs: Program[] = [];
    /** "Voice" in the advanced row: Male or Female, see VOICE_GENDER_OPTIONS. */
    readonly voiceGenders = VOICE_GENDER_OPTIONS;
    toolCallingReason: string | null = null;
    reasoningReason: string | null = null;
    /**
     * The stored images value. The switch is gone from the dialog, but the
     * field stays in the payload so an unrelated edit does not drop it.
     */
    private storedImages = false;
    @ViewChild("modalContent") modalContent: TemplateRef<any> | undefined;
    ngbModalRef?: NgbModalRef;
    subject!: Observable<SidebarElement[]>;
    models: AssistantModel[] = [];
    selectionModels: AssistantModel[] = [];
    storedProviderRef: string | null = null;
    cloudTokenStored = false;
    tokenProbe: TokenProbeState = "unknown";
    private probeCloudTokenStored = false;
    smartChatsEnabled = true;
    retiredNotice: string | null = null;
    readonly missingKeyMark = MISSING_KEY_MARK;
    readonly reasoningLevels = REASONING_EFFORTS;
    readonly reasoningEffortUnmanaged = REASONING_EFFORT_UNMANAGED;
    readonly reasoningEffortUnmanagedLabel = REASONING_EFFORT_UNMANAGED_LABEL;
    readonly reasoningEffortLabel = reasoningEffortLabel;
    readonly isProviderConfigured = isProviderConfigured;
    readonly isProviderOptionDisabled = isProviderOptionDisabled;
    button: {enabled: boolean; func: () => void} = {
        enabled: true,
        func: () => {
            return;
        },
    };

    /**
     * The nav's settings button opens this component's shared add/edit dialog.
     * Enabled only while at least one personality exists.
     */
    get editButton(): {
        enabled: boolean;
        func: (personalityId: string) => void;
    } {
        return {
            enabled: this.voiceAssistantService.personalities.length > 0,
            func: (personalityId: string) => this.openEditModal(personalityId),
        };
    }

    constructor(
        private voiceAssistantService: VoiceAssistantService,
        private modalService: NgbModal,
        private tokenService: TokenService,
        private channelCapability: ChannelCapabilityService,
    ) {}

    voiceAssistantActivationToggle = new FormControl(false);
    voiceAssistantActiveStatus = false;

    ngOnInit() {
        this.voiceAssistantService.assistantModelsSubject
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((models) => {
                this.models = models;
                this.rebuildSelection();
                this.changeDetector.markForCheck();
            });
        this.tokenService.tokenStatus$
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((status) => {
                const resolved = normalizeTokenStatus(status);
                this.probeCloudTokenStored = resolved.tokenExists === true;
                this.tokenProbe = resolved.service;
                this.rebuildSelection();
                this.changeDetector.markForCheck();
            });
        this.channelCapability.smartChatsEnabled$
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((enabled) => {
                this.smartChatsEnabled = enabled;
                this.changeDetector.markForCheck();
            });
        this.voiceAssistantService.programsSubject
            ?.pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((programs) => {
                this.programs = programs ?? [];
                this.changeDetector.markForCheck();
            });
        this.button.enabled = true;
        this.button.func = this.openAddModal;
        this.subject = this.voiceAssistantService.getSubject();
        this.personalityForm = new FormGroup({
            "name-input": new FormControl("", {
                nonNullable: true,
                validators: [
                    Validators.required,
                    Validators.minLength(2),
                    Validators.maxLength(255),
                    this.newNameValidator,
                ],
            }),
            gender: new FormControl(DEFAULT_VOICE_GENDER, {
                nonNullable: true,
                validators: [Validators.required],
            }),
            pausethreshold: new FormControl(0.8, {
                nonNullable: true,
                validators: [
                    Validators.required,
                    Validators.min(0.1),
                    Validators.max(3),
                ],
            }),
            messageHistory: new FormControl(10, {
                nonNullable: true,
                validators: [
                    Validators.required,
                    Validators.min(0),
                    Validators.max(20),
                ],
            }),
            assistantModel: new FormControl(DEFAULT_PROVIDER_REF, {
                nonNullable: true,
                validators: [Validators.required],
            }),
            channel: new FormControl(SMART_CHANNEL, {
                nonNullable: true,
                validators: [Validators.required],
            }),
            voiceInput: new FormControl(LOCAL_VOICE_INPUT, {
                nonNullable: true,
                validators: [Validators.required],
            }),
            voiceOutput: new FormControl(LOCAL_VOICE_OUTPUT, {
                nonNullable: true,
                validators: [Validators.required],
            }),
            toolCalling: new FormControl(true, {nonNullable: true}),
            live: new FormControl(false, {nonNullable: true}),
            idleTimeoutSeconds: new FormControl(DEFAULT_IDLE_TIMEOUT_SECONDS, {
                nonNullable: true,
                validators: [Validators.required, Validators.min(1)],
            }),
            reasoningEffort: new FormControl(NEW_PERSONALITY_REASONING_EFFORT, {
                nonNullable: true,
            }),
            useWakeWord: new FormControl(false, {nonNullable: true}),
            wakeUpProgram: new FormControl("", {nonNullable: true}),
            goSleepProgram: new FormControl("", {nonNullable: true}),
        });
        this.personalityForm.valueChanges
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => this.syncConstraints());
        this.syncConstraints();

        this.voiceAssistantService.uuidSubject
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((uuid: string) => {
                this.openEditModal(uuid);
            });
    }

    showModal = () => {
        // The dialog is left through Save or Cancel only: a click on the
        // backdrop or the Escape key no longer dismisses it, so an in-progress
        // edit cannot be lost (or silently kept) by an outside gesture.
        this.ngbModalRef = this.modalService.open(this.modalContent, {
            ariaLabelledBy: "modal-basic-title",
            size: "lg",
            windowClass: "cerebra-modal",
            backdropClass: "cerebra-modal-backdrop",
            backdrop: "static",
            keyboard: false,
        });
        return this.ngbModalRef;
    };

    deleteCurrentPersonality = () => {
        if (this.uuid) {
            this.voiceAssistantService.deletePersonalityById(this.uuid);
            this.uuid = undefined;
        }
        this.ngbModalRef?.close("deleted");
    };

    /** Edit closes at once; add stays open until the robot has confirmed. */
    savePersonality = () => {
        if (this.saving) {
            return;
        }
        if (!this.personalityForm.valid) {
            this.personalityForm.markAllAsTouched();
            return;
        }
        if (this.uuid) {
            this.editPersonality(this.uuid);
            this.ngbModalRef?.close("saved");
        } else {
            this.addPersonality();
        }
    };

    closeModal = () => {
        this.ngbModalRef?.close("cancelled");
    };

    /** Message shown under the name field, or null. */
    get nameError(): string | null {
        const control = this.personalityForm?.controls["name-input"];
        if (!control?.errors || !(control.dirty || control.touched)) {
            return null;
        }
        if (control.errors["required"]) {
            return "Enter a name.";
        }
        if (control.errors["nameTaken"]) {
            return "A personality with this name already exists.";
        }
        return control.errors["minlength"]
            ? "The name needs at least 2 characters."
            : "The name is too long.";
    }

    /**
     * Only for a new personality: the server has no unique rule, and editing an
     * existing one must behave as before.
     */
    private readonly newNameValidator = (
        control: AbstractControl,
    ): ValidationErrors | null => {
        if (this.uuid != null) {
            return null;
        }
        const raw = String(control.value ?? "");
        const name = raw.trim().toLowerCase();
        if (!name) {
            return raw ? {required: true} : null;
        }
        const taken = this.voiceAssistantService.personalities?.some(
            (p) => p.name?.trim().toLowerCase() === name,
        );
        return taken ? {nameTaken: true} : null;
    };

    adjustThreshold(step: string) {
        const newValue =
            (Number(this.personalityForm.controls["pausethreshold"].value) *
                10 +
                Number(step) * 10) /
            10;
        this.personalityForm.patchValue({
            pausethreshold: newValue,
        });
        if (this.personalityForm.controls["pausethreshold"].hasError("min")) {
            this.personalityForm.patchValue({
                pausethreshold: 0.1,
            });
        }
        if (this.personalityForm.controls["pausethreshold"].hasError("max")) {
            this.personalityForm.patchValue({
                pausethreshold: 3,
            });
        }
        this.thresholdString =
            this.personalityForm.controls["pausethreshold"].value.toFixed(1) +
            "s";
    }

    openAddModal = () => {
        this.saveError = null;
        this.createNotices = [];
        this.uuid = undefined;
        this.storedImages = false;
        this.storedProviderRef = null;
        this.rebuildSelection();
        const assistantModel = this.initialAssistantModel();
        // defaultChannel() reads the model control. Point it at the model
        // this dialog will show before reset() replaces the previous one.
        this.personalityForm.controls["assistantModel"].setValue(
            assistantModel,
            {emitEvent: false},
        );
        this.personalityForm.reset({
            gender: DEFAULT_VOICE_GENDER,
            pausethreshold: 0.8,
            messageHistory: 10,
            assistantModel,
            channel: this.defaultChannel(),
            voiceInput: this.newPersonalityVoiceInput(),
            voiceOutput: this.newPersonalityVoiceOutput(),
            toolCalling: true,
            live: false,
            idleTimeoutSeconds: DEFAULT_IDLE_TIMEOUT_SECONDS,
            reasoningEffort: NEW_PERSONALITY_REASONING_EFFORT,
            useWakeWord: false,
            wakeUpProgram: "",
            goSleepProgram: "",
        });
        this.thresholdString =
            this.personalityForm.controls["pausethreshold"].value + "s";
        this.showModal();
    };

    openEditModal = (uuid: string) => {
        this.saveError = null;
        this.uuid = uuid;
        if (this.uuid && this.voiceAssistantService.personalities.length > 0) {
            const updatePersonality = this.voiceAssistantService.getPersonality(
                this.uuid,
            );
            const dialog = readPersonalityDialog(updatePersonality);
            this.storedImages = dialog.images;
            this.storedProviderRef = updatePersonality?.providerRef ?? null;
            this.rebuildSelection();
            this.personalityForm.patchValue({
                "name-input": updatePersonality?.name,
                gender: updatePersonality?.gender,
                pausethreshold: updatePersonality?.pauseThreshold,
                messageHistory: updatePersonality?.messageHistory,
                assistantModel:
                    updatePersonality?.providerRef ?? DEFAULT_PROVIDER_REF,
                channel: updatePersonality?.channel ?? SMART_CHANNEL,
                voiceInput: dialog.voiceInput,
                voiceOutput: dialog.voiceOutput,
                toolCalling: dialog.toolCalling,
                live: dialog.live,
                idleTimeoutSeconds: dialog.idleTimeoutSeconds,
                reasoningEffort:
                    dialog.reasoningEffort ?? REASONING_EFFORT_UNMANAGED,
                useWakeWord: dialog.useWakeWord,
                wakeUpProgram: dialog.wakeUpProgram ?? "",
                goSleepProgram: dialog.goSleepProgram ?? "",
            });
            this.thresholdString =
                this.personalityForm.controls["pausethreshold"].value + "s";
            this.showModal();
        }
    };

    addPersonality() {
        if (this.saving) {
            return;
        }
        // The name rule reads the service list, which a reload replaces
        // without touching the control; validate against the list as it is now.
        this.revalidateName();
        if (!this.personalityForm.valid) {
            return;
        }
        const choice = providerRefFromSelection(
            String(this.personalityForm.controls["assistantModel"].value),
        );
        const dto = new VoiceAssistant(
            "",
            this.personalityForm.controls["name-input"].value,
            this.personalityForm.controls["gender"].value,
            this.personalityForm.controls["pausethreshold"].value,
            "",
            choice.assistantModelId,
            this.personalityForm.controls["messageHistory"].value,
            choice.providerRef,
            this.defaultChannel(),
            this.dialogFromForm(),
        );
        const knownIds =
            this.unconfirmed?.knownIds ??
            new Set(
                this.voiceAssistantService.personalities.map(
                    (p) => p.personalityId,
                ),
            );
        // The values of THIS attempt; a later edit must not pass as stored.
        const attempt = JSON.stringify({...dto, name: dto.name.trim()});
        const previous = this.unconfirmed;
        const sameName = (a: string, b: string) =>
            a.trim().toLowerCase() === b.trim().toLowerCase();
        this.saving = true;
        this.saveError = null;
        let listChecked = true;
        let ambiguous = false;
        const create$ = this.voiceAssistantService.createPersonality(dto);
        // After an unclear outcome the list is read first: the earlier request
        // may have been stored, and sending again would add it twice.
        const request$ = !previous
            ? create$
            : defer(() => {
                  listChecked = false;
                  return this.voiceAssistantService.reloadPersonalities();
              }).pipe(
                  switchMap((list) => {
                      listChecked = true;
                      const added = list.filter(
                          (p) => !knownIds.has(p.personalityId),
                      );
                      const matching = added.filter((p) =>
                          sameName(p.name, dto.name),
                      );
                      const earlier = added.some((p) =>
                          sameName(p.name, previous.attemptName),
                      );
                      // Proof needs exactly one new match with a valid ID whose
                      // stored writable fields agree with this unchanged form.
                      const stored = matching.length === 1 ? matching[0] : null;
                      if (
                          stored &&
                          attempt === previous.attempt &&
                          this.hasValidId(stored) &&
                          this.storedMatches(stored, dto)
                      ) {
                          return of(stored);
                      }
                      if (matching.length > 0 || earlier) {
                          // Conflicting, ambiguous or unproven: neither close
                          // nor post, let the user decide.
                          ambiguous = true;
                          return EMPTY;
                      }
                      return create$;
                  }),
              );
        request$
            .pipe(
                finalize(() => {
                    this.saving = false;
                    this.changeDetector.markForCheck();
                }),
            )
            .subscribe({
                complete: () => {
                    if (!ambiguous) {
                        return;
                    }
                    // The list now holds the earlier attempt; the form stays.
                    this.unconfirmed = null;
                    // The list changed under the form: show the name error now.
                    this.revalidateName();
                    this.saveError = `A personality named "${dto.name.trim()}" or the earlier attempt's name is in the list, but it cannot be confirmed as this save (the form changed, the stored values differ, or several entries match). Nothing was sent again and your entries are kept. Check the list, then change the name or close this dialog.`;
                    this.changeDetector.markForCheck();
                },
                next: (created) => {
                    this.unconfirmed = null;
                    this.ngbModalRef?.close("saved");
                    this.afterCreate(created);
                },
                error: (error) => {
                    const failure = describeRequestError(error);
                    if (!listChecked) {
                        this.saveError = `Adding the personality failed: the list could not be checked (${failure.reason}). Nothing was sent again.`;
                        return;
                    }
                    this.unconfirmed = failure.outcomeUnknown
                        ? {knownIds, attempt, attemptName: dto.name}
                        : null;
                    this.saveError = `Adding the personality failed: ${failure.reason}.`;
                    if (failure.outcomeUnknown) {
                        this.saveError +=
                            " It may still have been saved; the list is checked before it is sent again.";
                    }
                },
            });
    }

    /** Re-runs the name rules and shows a resulting error at the field. */
    private revalidateName(): void {
        const control = this.personalityForm.controls["name-input"];
        control.updateValueAndValidity({emitEvent: false});
        if (control.errors) {
            control.markAsTouched();
        }
        this.changeDetector.markForCheck();
    }

    private hasValidId(p: VoiceAssistant): boolean {
        return typeof p.personalityId === "string" && p.personalityId !== "";
    }

    /**
     * True when no persisted writable field of the stored record contradicts
     * the request. A field the list omits is no contradiction; server
     * metadata (id, profileProvisioned, needsNewModel) is not compared.
     */
    private storedMatches(stored: VoiceAssistant, sent: VoiceAssistant) {
        const norm = (v: unknown) => (v == null ? "" : v);
        const fields = [
            "gender",
            "description",
            "pauseThreshold",
            "assistantModelId",
            "messageHistory",
            "providerRef",
            "channel",
            "voiceInput",
            "voiceOutput",
            "toolCalling",
            "live",
            "idleTimeoutSeconds",
            "reasoningEffort",
            "useWakeWord",
            "wakeUpProgram",
            "goSleepProgram",
        ] as const;
        return fields.every((f) => {
            const have = (stored as unknown as Record<string, unknown>)[f];
            return (
                have === undefined ||
                String(norm(have)) === String(norm(sent[f]))
            );
        });
    }

    /** Problems after a confirmed create are reported apart from the save. */
    private afterCreate(created: VoiceAssistant): void {
        const id = created.personalityId;
        if (created.profileProvisioned === false) {
            this.createNotices.push(
                `${created.name} was added, but its profile was not set up. It cannot chat yet.`,
            );
        }
        if (this.chatService.chats.some((c) => c.personalityId === id)) {
            return;
        }
        this.chatService
            .createChat({topic: "Initial conversation", personalityId: id})
            .subscribe({
                error: (error) => {
                    this.createNotices.push(
                        `${
                            created.name
                        } was added, but its first chat could not be created: ${
                            describeRequestError(error).reason
                        }.`,
                    );
                    this.changeDetector.markForCheck();
                },
            });
    }

    editPersonality = (uuid: string) => {
        const updatePersonality = this.voiceAssistantService
            .getPersonality(uuid)
            ?.clone();
        if (updatePersonality) {
            updatePersonality.name =
                this.personalityForm.controls["name-input"].value;
            updatePersonality.gender =
                this.personalityForm.controls["gender"].value;
            updatePersonality.pauseThreshold =
                this.personalityForm.controls["pausethreshold"].value;
            updatePersonality.messageHistory =
                this.personalityForm.controls["messageHistory"].value;
            const choice = providerRefFromSelection(
                String(this.personalityForm.controls["assistantModel"].value),
            );
            updatePersonality.providerRef = choice.providerRef;
            updatePersonality.assistantModelId = choice.assistantModelId;
            updatePersonality.assignDialog(this.dialogFromForm());
            this.voiceAssistantService.updatePersonalityById(updatePersonality);
        }
        this.uuid = undefined;
    };

    providerOptionValue(model: AssistantModel): string {
        return providerOptionValueFor(model, this.storedProviderRef);
    }

    /** Option text: the model's name, plus its credential notice if it has one. */
    modelOptionLabel(model: AssistantModel): string {
        const notice = credentialNotice(
            model,
            this.cloudTokenStored,
            this.models,
            this.tokenProbe,
        );
        return notice == null
            ? model.visualName
            : `${model.visualName} (${notice})`;
    }

    needsAttention = (personalityId: string): boolean => {
        return this.attentionFor(personalityId) != null;
    };

    attentionLabel = (personalityId: string): string => {
        return this.attentionFor(personalityId)?.notice ?? MISSING_KEY_MARK;
    };

    /**
     * Hermes/Smart when the installer left smart chats on; Direct otherwise.
     * The dialog no longer offers a channel control.
     */
    private defaultChannel() {
        return this.smartChatsEnabled ? SMART_CHANNEL : DIRECT_CHANNEL;
    }

    get installationModeLabel(): string {
        return installationModeLabel(this.smartChatsEnabled);
    }

    get channelFixedByInstallation(): boolean {
        return channelFixedByInstallation(this.smartChatsEnabled);
    }

    readonly channelInstallationFixedExplanation =
        channelInstallationFixedExplanation();

    /**
     * Concrete catalogue row for a new personality. Naming that row as the
     * stored reference makes its option the model id, including when the
     * row is the catalogue default, so the control does not carry the
     * "default" pointer.
     */
    private initialAssistantModel(): string {
        const model = startingModelForNewPersonality(
            this.models,
            this.cloudTokenStored,
            this.tokenProbe,
        );
        if (model == null) {
            return DEFAULT_PROVIDER_REF;
        }
        this.storedProviderRef = String(model.id);
        return providerOptionValueFor(model, this.storedProviderRef);
    }

    get showIdleTimeout(): boolean {
        const live = this.personalityForm?.controls["live"];
        return live != null && live.value === true;
    }

    get noConfiguredModelsAvailable(): boolean {
        return this.selectionModels.length === 0;
    }

    openSmartConnectFromDialog(): void {
        this.ngbModalRef?.dismiss("smart-connect");
        this.tokenService.requestOpenModal?.();
    }

    openKeysFromDialog(): void {
        this.ngbModalRef?.dismiss("system-keys");
        void this.router.navigate(["/system/keys"]);
    }

    private rebuildSelection() {
        this.cloudTokenStored = effectiveCloudTokenStored(
            this.probeCloudTokenStored,
            this.models,
        );
        const personality =
            this.uuid == null
                ? undefined
                : this.voiceAssistantService.getPersonality(this.uuid);
        this.selectionModels = chatModelOptions(
            providersForSelection(
                retainGoneReference(
                    this.models,
                    this.storedProviderRef,
                    personality?.needsNewModel === true,
                ),
                this.storedProviderRef,
                this.cloudTokenStored,
                this.tokenProbe,
            ),
            this.models,
            this.cloudTokenStored,
            this.tokenProbe,
        );
        this.voiceInputs = voiceInputOptions(
            this.models,
            this.cloudTokenStored,
            this.tokenProbe,
        );
        this.voiceOutputs = voiceOutputOptions(
            this.models,
            this.cloudTokenStored,
            this.tokenProbe,
        );
        if (this.personalityForm != null) {
            this.syncConstraints();
        }
    }

    private dialogFromForm(): PersonalityDialogValues {
        this.syncConstraints();
        const raw = this.personalityForm.getRawValue();
        return enforcePersonalityDialog(
            {
                voiceInput: String(raw["voiceInput"]),
                voiceOutput: String(raw["voiceOutput"]),
                toolCalling: raw["toolCalling"] === true,
                images: this.storedImages,
                live: raw["live"] === true,
                idleTimeoutSeconds: Number(raw["idleTimeoutSeconds"]),
                reasoningEffort: reasoningEffortFromStored(
                    raw["reasoningEffort"] == null
                        ? null
                        : String(raw["reasoningEffort"]),
                ),
                useWakeWord: raw["useWakeWord"] === true,
                wakeUpProgram:
                    raw["wakeUpProgram"] == null
                        ? null
                        : String(raw["wakeUpProgram"]),
                goSleepProgram:
                    raw["goSleepProgram"] == null
                        ? null
                        : String(raw["goSleepProgram"]),
            },
            this.resolvedModel(),
            this.models.length > 0,
            this.models,
        );
    }

    private resolvedModel() {
        if (this.personalityForm == null || this.models.length === 0) {
            return null;
        }
        const selection = String(
            this.personalityForm.controls["assistantModel"].value,
        );
        return resolveProvider(
            providerRefFromSelection(selection).providerRef,
            this.models,
        );
    }

    private syncConstraints(): void {
        if (this.personalityForm == null) {
            return;
        }
        const loaded = this.models.length > 0;
        const model = this.resolvedModel();
        const tools = toolCallingAvailability(model, loaded);
        this.setBlocked(
            this.personalityForm.controls["toolCalling"],
            tools.disabled,
        );
        const reasoning = reasoningAvailability(model, loaded);
        this.setDisabled(
            this.personalityForm.controls["reasoningEffort"],
            reasoning.disabled,
        );
        this.applyDerivedLive(model, loaded);
        this.applyLiveVoiceConstraints(model, loaded);
        this.applyWakeWordConstraints();
        this.toolCallingReason = tools.reason;
        this.reasoningReason = reasoning.reason;
        this.retiredNotice = this.retiredNoticeForSelection();
    }

    private applyWakeWordConstraints(): void {
        const useWakeWord =
            this.personalityForm.controls["useWakeWord"]?.value === true;
        this.setDisabled(
            this.personalityForm.controls["wakeUpProgram"],
            !useWakeWord,
        );
        this.setDisabled(
            this.personalityForm.controls["goSleepProgram"],
            !useWakeWord,
        );
    }

    private applyLiveVoiceConstraints(
        model: AssistantModel | null,
        registryLoaded: boolean,
    ): void {
        const voiceInputControl = this.personalityForm.controls["voiceInput"];
        const voiceOutputControl = this.personalityForm.controls["voiceOutput"];
        const isLive = registryLoaded && model?.capabilities?.live === true;
        if (isLive) {
            const cloud = cloudSpeechOption(this.models);
            if (!this.voiceInputs.some((option) => option.id === cloud.id)) {
                this.voiceInputs = [cloud, ...this.voiceInputs];
            }
            if (!this.voiceOutputs.some((option) => option.id === cloud.id)) {
                this.voiceOutputs = [cloud, ...this.voiceOutputs];
            }
            if (voiceInputControl.value !== cloud.id) {
                voiceInputControl.setValue(cloud.id, {emitEvent: false});
            }
            if (voiceOutputControl.value !== cloud.id) {
                voiceOutputControl.setValue(cloud.id, {emitEvent: false});
            }
            this.setDisabled(voiceInputControl, true);
            this.setDisabled(voiceOutputControl, true);
            return;
        }
        this.setDisabled(voiceInputControl, false);
        this.setDisabled(voiceOutputControl, false);
        if (!registryLoaded) {
            return;
        }
        this.keepVoiceSelection(
            "voiceInput",
            this.voiceInputs,
            LOCAL_VOICE_INPUT,
        );
        this.keepVoiceSelection(
            "voiceOutput",
            this.voiceOutputs,
            LOCAL_VOICE_OUTPUT,
        );
    }

    /** The Live control is not a switch. It follows the chosen model. */
    private applyDerivedLive(
        model: AssistantModel | null,
        registryLoaded: boolean,
    ): void {
        if (!registryLoaded) {
            return;
        }
        const live = this.personalityForm.controls["live"];
        const derived = model?.capabilities?.live === true;
        if (live.value !== derived) {
            live.setValue(derived, {emitEvent: false});
        }
        if (live.enabled) {
            live.disable({emitEvent: false});
        }
    }

    private attentionFor(personalityId: string) {
        const personality =
            this.voiceAssistantService.getPersonality(personalityId);
        if (personality == null) {
            return null;
        }
        return personalityAttention(
            personality.providerRef,
            this.models,
            this.cloudTokenStored,
            personality.needsNewModel,
            this.tokenProbe,
        );
    }

    private retiredNoticeForSelection(): string | null {
        if (this.personalityForm == null) {
            return null;
        }
        const personality =
            this.uuid == null
                ? undefined
                : this.voiceAssistantService.getPersonality(this.uuid);
        const selection = providerRefFromSelection(
            String(this.personalityForm.controls["assistantModel"].value),
        ).providerRef;
        const attention = personalityAttention(
            selection,
            retainGoneReference(
                this.models,
                this.storedProviderRef,
                personality?.needsNewModel === true,
            ),
            this.cloudTokenStored,
            personality?.needsNewModel === true,
            this.tokenProbe,
        );
        if (attention?.reason !== "retired") {
            return null;
        }
        return attention.notice;
    }

    private keepVoiceSelection(
        controlName: string,
        options: VoiceBackendOption[],
        fallback: string,
    ): void {
        const control = this.personalityForm.controls[controlName];
        const current = String(control.value);
        const next = reconcileVoiceSelection(
            current,
            options,
            fallback,
            this.tokenProbe,
            this.models,
        );
        if (next !== current) {
            control.setValue(next, {emitEvent: false});
        }
    }

    /**
     * A new personality starts on the first offered speech option. The
     * options are ordered pib.Cloud, local, other providers, so this is
     * pib.Cloud while that row is offered and the local engine otherwise.
     */
    private newPersonalityVoiceInput(): string {
        return this.voiceInputs[0]?.id ?? LOCAL_VOICE_INPUT;
    }

    private newPersonalityVoiceOutput(): string {
        return this.voiceOutputs[0]?.id ?? LOCAL_VOICE_OUTPUT;
    }

    private setBlocked(control: AbstractControl, blocked: boolean): void {
        if (blocked) {
            if (control.value !== false) {
                control.setValue(false, {emitEvent: false});
            }
            if (control.enabled) {
                control.disable({emitEvent: false});
            }
            return;
        }
        if (control.disabled) {
            control.enable({emitEvent: false});
        }
    }

    /**
     * Greys a control out without touching its value. Reasoning keeps its
     * stored level while the chosen row cannot be given one.
     */
    private setDisabled(control: AbstractControl, disabled: boolean): void {
        if (disabled) {
            if (control.enabled) {
                control.disable({emitEvent: false});
            }
            return;
        }
        if (control.disabled) {
            control.enable({emitEvent: false});
        }
    }
}
