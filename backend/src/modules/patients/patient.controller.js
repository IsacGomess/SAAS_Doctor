const { ZodError } = require('zod');
const PatientService = require('./patient.service.js');
const { profissionalPodeConfirmarExecucao, buscarAgendamentoClinico } = require('./execucao.service.js');
const Appointment = require('../appointments/appointment.model.js');
const PatientCharge = require('./patient-financial.model.js');
const {
  registerPatientSchema,
  updatePatientSchema,
  medicalRecordSchema,
  evolutionSchema,
  prescriptionSchema,
  patientListQuerySchema,
  patientFinancialMonthSchema,
  patientChargeSchema,
  patientPaymentSchema,
  patientIdParamSchema,
  cancelItemSchema,
  signItemSchema
} = require('./patient.validator.js');

// Authorization is centralized in PatientService.findAccessiblePatient

const hasProfessionalPlan = (req) => req?.subscription?.plan === 'professional';

const isRecepcionistaWithoutProfessionalPlan = (req) => (
  req?.user?.role === 'recepcionista' && !hasProfessionalPlan(req)
);

const isMissingProfessionalRegistration = (req) => (
  !req?.user?.registroProf || !String(req.user.registroProf).trim()
);

const shouldRequireProfessionalRegistration = (req) => (
  req?.user && (req.user.role !== 'recepcionista' || hasProfessionalPlan(req))
);

const getRegistrationSettingsAreaText = (req) => (
  hasProfessionalPlan(req) ? 'na seção Meus dados profissionais' : 'na área da clínica'
);

exports.registerPatient = async (req, res) => {
  try {
    const validatedData = registerPatientSchema.parse(req.body);

    if (!req.userId) {
      return res.status(401).json({ success: false, message: 'Usuário não autenticado' });
    }

    const newPatient = await PatientService.registerPatient(validatedData, req.userId, req.clinicaId);
    return res.status(201).json({ success: true, message: 'Paciente registrado com sucesso', patient: newPatient });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        success: false,
        message: 'Dados inválidos.',
        errors: error.flatten().fieldErrors
      });
    }

    return res.status(500).json({ message: 'Erro ao registrar paciente', error: error.message });
  }
};

exports.getPatients = async (req, res) => {
  try {
    const patients = await PatientService.getPatients(req.userId, req.clinicaId);
    return res.status(200).json({ success: true, patients });
  } catch (error) {
    return res.status(500).json({ message: 'Erro ao obter pacientes', error: error.message });
  }
};

exports.getPatientsPage = async (req, res) => {
  try {
    const query = patientListQuerySchema.parse(req.query);
    const result = await PatientService.getPatientsPage(req.userId, req.clinicaId, query);
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ success: false, message: 'Parâmetros de paginação inválidos.', errors: error.flatten().fieldErrors });
    }
    return res.status(500).json({ message: 'Erro ao listar pacientes paginados', error: error.message });
  }
};

exports.getPatientFinancialSummary = async (req, res) => {
  try {
    const { patientId } = patientIdParamSchema.parse(req.params);
    const { month } = patientFinancialMonthSchema.parse(req.query);
    const summary = await PatientService.getPatientFinancialSummary(patientId, req.userId, req.clinicaId, month || PatientService.getCurrentMonthKey());
    return res.status(200).json({ success: true, summary });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ success: false, message: 'Parâmetros inválidos.', errors: error.flatten().fieldErrors });
    }
    if (error.message === 'PATIENT_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }
    return res.status(500).json({ message: 'Erro ao consultar financeiro do paciente', error: error.message });
  }
};

exports.getPatientCharges = async (req, res) => {
  try {
    const { patientId } = patientIdParamSchema.parse(req.params);
    const charges = await PatientService.getPatientCharges(patientId, req.userId, req.clinicaId);
    return res.status(200).json({ success: true, charges });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ success: false, message: 'ID do paciente inválido', errors: error.flatten().fieldErrors });
    }
    if (error.message === 'PATIENT_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }
    return res.status(500).json({ message: 'Erro ao consultar cobranças do paciente', error: error.message });
  }
};

exports.createPatientCharge = async (req, res) => {
  try {
    const { patientId } = patientIdParamSchema.parse(req.params);
    const payload = patientChargeSchema.parse(req.body);
    const charge = await PatientService.createPatientCharge(patientId, req.userId, req.clinicaId, payload);
    return res.status(201).json({ success: true, charge });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ success: false, message: 'Dados da cobrança inválidos.', errors: error.flatten().fieldErrors });
    }
    if (error.message === 'PATIENT_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }
    if (error.message === 'INVALID_CHARGE_DESCRIPTION' || error.message === 'INVALID_CHARGE_AMOUNT' || error.message === 'INVALID_DUE_DATE') {
      return res.status(400).json({ success: false, message: 'Dados da cobrança inválidos.' });
    }
    if (error.message === 'DUPLICATE_CHARGE') {
      return res.status(409).json({ success: false, message: 'Já existe uma cobrança duplicada para esse paciente, período e descrição.' });
    }
    return res.status(500).json({ message: 'Erro ao criar cobrança', error: error.message });
  }
};

exports.updatePatientCharge = async (req, res) => {
  try {
    const { patientId, chargeId } = req.params;
    if (!patientId || !chargeId) {
      return res.status(400).json({ success: false, message: 'Parâmetros inválidos.' });
    }

    const payload = patientChargeSchema.partial().parse(req.body);
    const charge = await PatientService.updatePatientCharge(patientId, chargeId, req.userId, req.clinicaId, payload);
    return res.status(200).json({ success: true, charge });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ success: false, message: 'Dados da cobrança inválidos.', errors: error.flatten().fieldErrors });
    }
    if (error.message === 'PATIENT_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }
    if (error.message === 'CHARGE_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Cobrança não encontrada' });
    }
    return res.status(500).json({ message: 'Erro ao atualizar cobrança', error: error.message });
  }
};

exports.createPatientPayment = async (req, res) => {
  try {
    const { patientId, chargeId } = req.params;
    if (!patientId || !chargeId) {
      return res.status(400).json({ success: false, message: 'Parâmetros inválidos.' });
    }

    const payload = patientPaymentSchema.parse(req.body);
    const charge = await PatientService.addPaymentToCharge(patientId, chargeId, req.userId, req.clinicaId, payload);
    return res.status(201).json({ success: true, charge });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ success: false, message: 'Dados do pagamento inválidos.', errors: error.flatten().fieldErrors });
    }
    if (error.message === 'PATIENT_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }
    if (error.message === 'CHARGE_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Cobrança não encontrada' });
    }
    if (error.message === 'PAYMENT_EXCEEDS_CHARGE') {
      return res.status(400).json({ success: false, message: 'O valor do pagamento não pode exceder o total da cobrança.' });
    }
    return res.status(500).json({ message: 'Erro ao registrar pagamento', error: error.message });
  }
};

exports.updatePatient = async (req, res) => {
  try {
    const { patientId } = patientIdParamSchema.parse(req.params);
    const payload = updatePatientSchema.parse(req.body);

    const patient = await PatientService.findAccessiblePatient(patientId, req.userId, req.clinicaId);
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }

    const updatedPatient = await PatientService.updatePatient(patientId, req.userId, req.clinicaId, payload);
    return res.status(200).json({ success: true, message: 'Dados do paciente atualizados com sucesso', patient: updatedPatient });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        success: false,
        message: 'Dados inválidos.',
        errors: error.flatten().fieldErrors
      });
    }

    if (error.message === 'PATIENT_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }

    if (error?.code === 11000 || /duplicate key/i.test(error?.message || '')) {
      return res.status(409).json({ success: false, message: 'Já existe um paciente cadastrado com esse CPF.' });
    }

    if (error?.name === 'ValidationError') {
      return res.status(400).json({ success: false, message: 'Dados inválidos para atualização do paciente.' });
    }

    return res.status(500).json({ message: 'Erro ao atualizar paciente', error: error.message });
  }
};

exports.medicalRecord = async (req, res) => {
  try {
    const recordData = medicalRecordSchema.parse(req.body);
    // Exige registro para cargos clínicos e para qualquer usuário no plano Professional.
    if (shouldRequireProfessionalRegistration(req) && isMissingProfessionalRegistration(req)) {
      return res.status(403).json({ success: false, message: `É necessário cadastrar número de registro profissional na sua conta antes de registrar dados no prontuário. Por favor, adicione seu número ${getRegistrationSettingsAreaText(req)}.` });
    }
    const patient = await PatientService.findAccessiblePatient(recordData.patientId, req.userId, req.clinicaId);
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }

    const newDataPatient = await PatientService.createMedicalRecord(recordData, req.userId);
    return res.status(201).json({ success: true, message: 'Dados do paciente registrados com sucesso', dataPatient: newDataPatient });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        success: false,
        message: 'Dados inválidos.',
        errors: error.flatten().fieldErrors
      });
    }

    return res.status(500).json({ message: 'Erro ao registrar dados do paciente', error: error.message });
  }
};

exports.getMedicalRecords = async (req, res) => {
  try {
    const { patientId } = patientIdParamSchema.parse(req.params);
    const patient = await PatientService.findAccessiblePatient(patientId, req.userId, req.clinicaId);
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }

    // Recepcionistas só são bloqueados fora do plano Professional
    if (isRecepcionistaWithoutProfessionalPlan(req)) {
      return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    const records = await PatientService.getMedicalRecords(patientId);
    if (!records || records.length === 0) {
      return res.status(404).json({ success: true, message: 'Nenhum registro médico encontrado' });
    }

    return res.status(200).json({ success: true, count: records.length, records });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        success: false,
        message: 'ID de paciente inválido',
        errors: error.flatten().fieldErrors
      });
    }

    return res.status(500).json({ message: 'Erro ao obter dados do paciente', error: error.message });
  }
};

exports.evolution = async (req, res) => {
  try {
    const evolutionData = evolutionSchema.parse(req.body);
    const patient = await PatientService.findAccessiblePatient(evolutionData.patientId, req.userId, req.clinicaId);
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }

    // Recepcionistas só são bloqueados fora do plano Professional
    if (isRecepcionistaWithoutProfessionalPlan(req)) {
      return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    // Exige registro para cargos clínicos e para qualquer usuário no plano Professional.
    if (shouldRequireProfessionalRegistration(req) && isMissingProfessionalRegistration(req)) {
      return res.status(403).json({ success: false, message: `É necessário cadastrar número de registro profissional na sua conta antes de registrar evoluções. Por favor, adicione seu número ${getRegistrationSettingsAreaText(req)}.` });
    }

    if (evolutionData.agendamentoId) {
      if (!evolutionData.evolutionText) {
        return res.status(422).json({ success: false, message: 'Descreva a evolução clínica do atendimento.' });
      }
      const vinculoPermitido = profissionalPodeConfirmarExecucao(req.clinicaId, req.user) &&
        String(patient.clinicaId) === String(req.clinicaId) &&
        await buscarAgendamentoClinico({
          clinicaId: req.clinicaId, pacienteId: evolutionData.patientId, executanteId: req.userId
        }, evolutionData.agendamentoId).select('_id').lean();
      if (!vinculoPermitido) {
        return res.status(422).json({ success: false, message: 'Agendamento indisponível para este paciente e profissional.' });
      }
    }
    const newEvolution = await PatientService.createEvolution(evolutionData, req.userId, patient.clinicaId);
    return res.status(201).json({ success: true, message: 'Evolução registrada com sucesso', evolutions: newEvolution });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        success: false,
        message: 'Dados inválidos.',
        errors: error.flatten().fieldErrors
      });
    }

    return res.status(500).json({ message: 'Erro ao registrar evolução', error: error.message });
  }
};

exports.getEvolutions = async (req, res) => {
  try {
    const { patientId } = patientIdParamSchema.parse(req.params);
    // Recepcionistas só são bloqueados fora do plano Professional
    if (isRecepcionistaWithoutProfessionalPlan(req)) {
      return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    // Exige registro para cargos clínicos e para qualquer usuário no plano Professional.
    if (shouldRequireProfessionalRegistration(req) && isMissingProfessionalRegistration(req)) {
      return res.status(403).json({ success: false, message: `É necessário cadastrar número de registro profissional na sua conta para visualizar evoluções. Por favor, adicione seu número ${getRegistrationSettingsAreaText(req)}.` });
    }

    const patient = await PatientService.findAccessiblePatient(patientId, req.userId, req.clinicaId);
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }

    const contextoConfirmacao = profissionalPodeConfirmarExecucao(req.clinicaId, req.user) &&
      String(patient.clinicaId) === String(req.clinicaId) ? { clinicaId: req.clinicaId, executanteId: req.userId } : null;
    const evolutions = await PatientService.getEvolutions(patientId, contextoConfirmacao);
    if (!evolutions || evolutions.length === 0) {
      return res.status(404).json({ success: true, message: 'Nenhuma evolução encontrada' });
    }
    res.set('Cache-Control', 'private, no-store');
    return res.status(200).json({ success: true, count: evolutions.length, evolutions });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        success: false,
        message: 'ID de paciente inválido',
        errors: error.flatten().fieldErrors
      });
    }

    return res.status(500).json({ message: 'Erro ao obter evolução', error: error.message });
  }
};

exports.prescription = async (req, res) => {
  try {
    const prescriptionData = prescriptionSchema.parse(req.body);
    const patient = await PatientService.findAccessiblePatient(prescriptionData.patientId, req.userId, req.clinicaId);
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }

    // Recepcionistas só são bloqueados fora do plano Professional
    if (isRecepcionistaWithoutProfessionalPlan(req)) {
      return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    // Exige registro para cargos clínicos e para qualquer usuário no plano Professional.
    if (shouldRequireProfessionalRegistration(req) && isMissingProfessionalRegistration(req)) {
      return res.status(403).json({ success: false, message: `É necessário cadastrar número de registro profissional na sua conta antes de registrar prescrições. Por favor, adicione seu número ${getRegistrationSettingsAreaText(req)}.` });
    }

    const newPrescription = await PatientService.createPrescription(prescriptionData, req.userId);
    return res.status(201).json({ success: true, message: 'Prescrição registrada com sucesso', prescription: newPrescription });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        success: false,
        message: 'Dados inválidos.',
        errors: error.flatten().fieldErrors
      });
    }

    return res.status(500).json({ message: 'Erro ao registrar prescrição', error: error.message });
  }
};

exports.getPrescriptions = async (req, res) => {
  try {
    const { patientId } = patientIdParamSchema.parse(req.params);
    // Recepcionistas só são bloqueados fora do plano Professional
    if (isRecepcionistaWithoutProfessionalPlan(req)) {
      return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }
    const patient = await PatientService.findAccessiblePatient(patientId, req.userId, req.clinicaId);
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }

    const prescriptions = await PatientService.getPrescriptions(patientId);
    if (!prescriptions || prescriptions.length === 0) {
      return res.status(404).json({ success: true, message: 'Nenhuma prescrição encontrada' });
    }
    return res.status(200).json({ success: true, count: prescriptions.length, prescriptions });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        success: false,
        message: 'ID de paciente inválido',
        errors: error.flatten().fieldErrors
      });
    }

    return res.status(500).json({ message: 'Erro ao obter prescrições', error: error.message });
  }
};

exports.cancelItem = async (req, res) => {
  try {
    const { patientId } = patientIdParamSchema.parse(req.params);
    const { itemId, type } = cancelItemSchema.parse(req.body);
    const patient = await PatientService.findAccessiblePatient(patientId, req.userId, req.clinicaId);
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }

    // Busca o documento para checar ownership
    let Model;
    if (type === 'evolution') Model = require('./evolution.model.js');
    else if (type === 'medicalRecord') Model = require('./medicalRecord.model.js');
    else if (type === 'prescription') Model = require('./prescription.model.js');
    else return res.status(400).json({ success: false, message: 'Tipo inválido' });

    const doc = await Model.findOne({ _id: itemId, patientId });
    if (!doc) return res.status(404).json({ success: false, message: 'Item não encontrado' });

    // Recepcionistas não podem cancelar
    if (req.user && req.user.role === 'recepcionista') {
      return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    // Somente administrador ou autor do registro pode cancelar
    if (req.user && req.user.role !== 'administrador') {
      // owner check: documents store belongsTo
      if (!doc.belongsTo || doc.belongsTo.toString() !== req.userId.toString()) {
        return res.status(403).json({ success: false, message: 'Apenas o autor ou administrador pode cancelar este item.' });
      }
    }

    const updated = await PatientService.cancelItem(patientId, type, itemId, req.userId);
    return res.status(200).json({ success: true, message: 'Item marcado como cancelado', item: updated });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ success: false, message: 'Dados inválidos.', errors: error.flatten().fieldErrors });
    }
    return res.status(500).json({ message: 'Erro ao cancelar item', error: error.message });
  }
};

exports.signItem = async (req, res) => {
  try {
    const { patientId } = patientIdParamSchema.parse(req.params);
    const { itemId, type } = signItemSchema.parse(req.body);
    const patient = await PatientService.findAccessiblePatient(patientId, req.userId, req.clinicaId);
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Paciente não encontrado' });
    }

    let Model;
    if (type === 'evolution') Model = require('./evolution.model.js');
    else if (type === 'medicalRecord') Model = require('./medicalRecord.model.js');
    else if (type === 'prescription') Model = require('./prescription.model.js');
    else return res.status(400).json({ success: false, message: 'Tipo inválido' });

    const doc = await Model.findOne({ _id: itemId, patientId });
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Item não encontrado' });
    }

    if (doc.canceled) {
      return res.status(409).json({ success: false, message: 'Não é possível registrar assinatura em item cancelado.' });
    }

    if (doc.signingRecord?.completed) {
      return res.status(409).json({ success: false, message: 'As assinaturas deste item já foram registradas.' });
    }

    // Recepcionistas seguem a mesma regra de acesso aplicada nas seções clínicas.
    if (isRecepcionistaWithoutProfessionalPlan(req)) {
      return res.status(403).json({ success: false, message: 'Acesso negado.' });
    }

    // Em contexto de clínica, mantém a regra de ownership (autor/admin).
    // Em contexto Professional (sem clínica), o acesso já é garantido por findAccessiblePatient.
    if (req.clinicaId && req.user && req.user.role !== 'administrador') {
      if (!doc.belongsTo || doc.belongsTo.toString() !== req.userId.toString()) {
        return res.status(403).json({ success: false, message: 'Apenas o autor ou administrador pode registrar assinaturas deste item.' });
      }
    }

    const updated = await PatientService.signItem(patientId, type, itemId, req.userId);
    if (!updated) {
      return res.status(409).json({ success: false, message: 'Não foi possível concluir a sessão de assinaturas. Atualize e tente novamente.' });
    }

    return res.status(200).json({
      success: true,
      message: 'Assinaturas registradas com sucesso.',
      item: updated
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ success: false, message: 'Dados inválidos.', errors: error.flatten().fieldErrors });
    }

    return res.status(500).json({ message: 'Erro ao registrar assinaturas', error: error.message });
  }
};
