const Clinica = require('./clinic.model');

class ClinicService {
    async create(clinicData, donoId) {
        return Clinica.create({
            ...clinicData,
            donoId
        });
    }

    async findById(clinicId) {
        // populate donoId to include administrator's public info
        return await Clinica.findById(clinicId).populate('donoId', '_id name email registroProf role');
    }
}
module.exports = new ClinicService();
